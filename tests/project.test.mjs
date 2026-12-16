import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,toNamespacedPath} from 'node:path';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {git} from '../git.mjs';
import {projectId} from '../project.mjs';

test('desktop matches the calling thread only, including Windows paths and nested projects',async t=>{
  const home=await mkdtemp(join(await realpath(tmpdir()),'panel-threads-'));
  t.after(()=>rm(home,{recursive:true,force:true,maxRetries:3}));
  const first=join(home,'项目 A'),second=join(home,'项目 B'),folder=join(second,'子目录');
  const nested=join(second,'nested');
  await mkdir(folder,{recursive:true});
  for(const root of [first,second,nested])await git(home,['init','--initial-branch=main',root]);
  const ids=[first,second,folder,nested,home].map(()=>randomUUID());
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(join(home,'state_5.sqlite'));
  try {
    db.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, cwd TEXT)');
    const insert=db.prepare('INSERT INTO threads VALUES (?,?)');
    [first,second,folder,nested,home].forEach((cwd,i)=>insert.run(ids[i],toNamespacedPath(cwd)));
  }finally{db.close()}
  const repos=[{id:'a',root:first},{id:'b',root:second}];
  assert.equal(await projectId(repos,{threadId:ids[1]},home),'b');
  assert.equal(await projectId(repos,{thread_id:ids[2]},home),'b');
  assert.equal(await projectId(repos,{threadId:ids[3]},home),null);
  assert.equal(await projectId(repos,{threadId:ids[4]},home),null);
  assert.equal(await projectId(repos,{threadId:ids[0]},first),null);
  assert.equal(await projectId(repos,{threadId:"' OR 1=1"},home),null);
  await writeFile(join(home,'config.toml'),[first,second].map(root=>
    '[projects.'+JSON.stringify(root)+']\ntrust_level = "trusted"\n').join(''));
  // One MCP process, two simultaneous projects, then switch back. A missing
  // host ID must not inherit a previous selection or trust user-supplied args.
  const calls=[ids[1],ids[0],ids[1],undefined].map((threadId,id)=>JSON.stringify({
    jsonrpc:'2.0',id,method:'tools/call',params:{name:'git_query',_meta:{threadId},arguments:{op:'list',threadId:ids[0]}}
  })).join('\n')+'\n';
  const raw=await new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,['plugin.mjs'],{cwd:join(import.meta.dirname,'..'),windowsHide:true,
      env:{...process.env,CODEX_HOME:home,CODEX_SQLITE_HOME:home,LOCALAPPDATA:home},timeout:15000},
      (err,out)=>err?reject(err):resolve(out));
    child.stdin.end(calls);
  });
  const results=raw.trim().split('\n').map(x=>JSON.parse(x)).sort((a,b)=>a.id-b.id);
  assert.deepEqual(results.map(({result:{structuredContent:{repos,projectId}}})=>
    repos.find(r=>r.id===projectId)?.root),[second,first,second,undefined]);
});
