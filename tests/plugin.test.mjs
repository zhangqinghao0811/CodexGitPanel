import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, mkdir, realpath, rm} from 'node:fs/promises';
import {join, basename} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {git} from '../git.mjs';
import {repositories} from '../repositories.mjs';
import {makePlugin} from '../plugin.mjs';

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
