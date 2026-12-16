import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, mkdir, realpath, rm} from 'node:fs/promises';
import {join, basename} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {git} from '../git.mjs';
import {repositories} from '../repositories.mjs';
import {makePlugin} from '../plugin.mjs';

test('packaged menu and file launchers work before Git discovery and serve both bundled views',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'panel-pack-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const folder=join(temp,'安装目录 GitPanel');
  await promisify(execFile)(process.execPath,[join(import.meta.dirname,'..','pack-plugin.mjs'),folder],{windowsHide:true});
  for(const guide of ['PLUGIN.md','PLUGIN.en.md']){
    assert.equal(await readFile(join(folder,guide),'utf8'), await readFile(join(import.meta.dirname,'..',guide),'utf8'));
  }
  const json=async file=>JSON.parse(await readFile(file,'utf8'));
  const catalog=await json(join(folder,'.agents','plugins','marketplace.json'));
  const pluginRoot=join(folder,catalog.plugins[0].source.path);
  const manifest=await json(join(pluginRoot,'plugin.json'));
  const config=(await json(join(pluginRoot,'mcp.json'))).mcpServers.git_panel;
  assert.equal(manifest.name,catalog.plugins[0].name);
  assert.equal(config.type,'stdio');
  const modulePath=config.args[0].replace('${PLUGIN_ROOT}',pluginRoot);
  const mod=await import(pathToFileURL(modulePath).href);
  let scans=0;
  const dispatch=mod.makePlugin(async()=>{scans++;return {list:()=>[]}},temp);
  assert.equal((await dispatch({method:'initialize'})).serverInfo.version,manifest.version);
  const {tools}=await dispatch({method:'tools/list'});
  const launcher=tools.find(tool=>tool._meta['openai/ui']?.entrypoints[0].type==='thread');
  const file={name:'源代码管理.gitpanel',resourceUri:'file:///panel.gitpanel'};
  assert.match(await readFile(join(folder,file.name),'utf8'),/Git 源代码管理/);
  const fileTool=ext=>tools.find(tool=>tool._meta['openai/ui']?.entrypoints[0].extensions?.includes(ext));
  const shortcut=fileTool('.gitpanel'),view=fileTool('.gitpaneldiff');
  assert.equal(launcher._meta.ui.resourceUri,shortcut._meta.ui.resourceUri);
  assert.notEqual(view._meta.ui.resourceUri,shortcut._meta.ui.resourceUri);
  const call=(name,args={})=>dispatch({method:'tools/call',params:{name,arguments:args}});
  for(const item of [launcher,shortcut,view]){
    const input=item===launcher?{}:{file:item===view?{...file,name:'change.gitpaneldiff'}:file};
    const result=await call(item.name,input);
    assert.equal(result.structuredContent.ready,true);
    if(item===view)assert.deepEqual(result.structuredContent.file,input.file);
    const resource=await dispatch({method:'resources/read',params:{uri:item._meta.ui.resourceUri}});
    assert.match(resource.contents[0].text,item===view?/git_view_diff/:/git_diff_tab/);
  }
  assert.equal(scans,0);
  await Promise.all([call('git_query',{op:'list'}),call('git_query',{op:'list'})]);
  assert.equal(scans,1);
});

test('MCP desktop plugin serves both UI resources over stdio; tools are app-only',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'panel-protocol-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const requests=[
    ['initialize',{protocolVersion:'2025-11-25'}],['tools/list'],['resources/list'],
    ['resources/read',{uri:'ui://git-panel/changes.html'}],['resources/read',{uri:'ui://git-panel/diff.html'}]
  ].map(([method,params],id)=>JSON.stringify({jsonrpc:'2.0',id,method,params:params||{}})).join('\n')+'\n';
  const raw=await new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,['plugin.mjs'],{cwd:join(import.meta.dirname,'..'),windowsHide:true,
      env:{...process.env,LOCALAPPDATA:temp,CODEX_HOME:temp},timeout:12000},
      (err,out)=>err?reject(err):resolve(out));
    child.stdin.end(requests);
  });
  const responses=raw.trim().split('\n').map(x=>JSON.parse(x)).sort((a,b)=>a.id-b.id);
  assert.equal(responses.length,5);
  assert.equal(responses[0].result.serverInfo.name,'git-panel');
  const {tools}=responses[1].result;
  for(const item of tools)assert.deepEqual(item._meta.ui.visibility,['app']);
  assert.equal(tools[0]._meta['openai/ui'].entrypoints[0].type,'thread');
  assert.deepEqual(tools[1]._meta['openai/ui'].entrypoints[0].extensions,['.gitpaneldiff']);
  assert.deepEqual(tools.find(t=>t.name==='git_panel_file')._meta['openai/ui'].entrypoints,[{type:'file',extensions:['.gitpanel']}]);
  assert.equal(responses[2].result.resources.length,2);
  for(const response of responses.slice(3)) {
    const doc=response.result.contents[0].text;
    assert.doesNotMatch(doc,/<script [^>]*src=|<link [^>]*href=/);
    const script=doc.match(/<script type="module">([\s\S]+?)<\/script>/)[1];
    assert.doesNotThrow(()=>new Function(script));
    assert.match(script,/openai\/files\/open/);
  }
});
test('plugin uses real paths for files and separate refreshable working + staged tabs, never copies source into markers',async t=>{
  const parent=await realpath(tmpdir()),temp=await mkdtemp(join(parent,'panel-ui-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const root=join(temp,'测试仓库');await mkdir(root);
  await git(root,['init','--initial-branch=main']);
  const file='示例 [1].gd';
  await writeFile(join(root,file),'secret:staged\n');
  await git(root,['add','--',file]);
  await writeFile(join(root,file),'secret:changed\n');
  const list=await repositories(temp,async()=>[root]);
  const id=list.list()[0].id;
  const dispatch=makePlugin(list,temp);
  async function call(name,args,fail=false){
    const res=await dispatch({method:'tools/call',params:{name,arguments:args}});
    assert.equal(!!res.isError,fail,res.content[0]?.text);
    return res.structuredContent;
  }
  const ref={id,path:file,scope:'working'};
  const origin=await call('git_query',{...ref,op:'source'});
  assert.equal(origin.path,join(root,file));
  await call('git_query',{...ref,path:'../escape',op:'source'},true);
  await call('git_query',{op:'mutate',id,action:'stageAll'},true);
  const work=await call('git_diff_tab',ref);
  const index=await call('git_diff_tab',{...ref,scope:'staged'});
  assert.notEqual(work.path,index.path);
  for(const file of [work,index]) {
    assert.ok(file.path.startsWith(join(temp,'views')));
    assert.doesNotMatch(await readFile(file.path,'utf8'),/secret|patch/);
  }
  const get=target=>call('git_view_diff',{name:basename(target.path)});
  assert.match((await get(work)).patch,/^\+secret:changed$/m);
  assert.match((await get(index)).patch,/^\+secret:staged$/m);
  await writeFile(join(root,file),'secret:refreshed\n');
  assert.match((await get(work)).patch,/^\+secret:refreshed$/m);
  await call('git_view_diff',{name:'../'+basename(work.path)},true);
  await writeFile(work.path,'{}');
  await call('git_view_diff',{name:basename(work.path)},true);
});
