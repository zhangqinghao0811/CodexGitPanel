import {readdir,realpath} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {rootOf} from './repositories.mjs';

// A bundled MCP server runs in the plugin cache, even with cwd omitted.
// The desktop attaches a thread ID to tools/call. Resolve only its working
// directory, never the most recent thread, titles, rollouts or chat content.
async function threadDirectory(id,home) {
  const files=(await readdir(home)).filter(name=>/^state_\d+\.sqlite$/.test(name));
  const latest=files.sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))[0];
  if(!latest)return;
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(path.join(home,latest),{readOnly:true});
  try {
    return db.prepare('SELECT cwd FROM threads WHERE id = ?').get(id)?.cwd;
  } finally { db.close(); }
}

export async function projectId(repos,meta,home=process.env.CODEX_SQLITE_HOME||process.env.CODEX_HOME||path.join(homedir(),'.codex')) {
  const id=meta?.threadId??meta?.thread_id;
  if(typeof id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)||!repos.length)return null;
  try {
    const cwd=await threadDirectory(id,home);
    if(typeof cwd!=='string')return null;
    const local=cwd.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/,'');
    if(!path.isAbsolute(local)||local.startsWith('\\\\')||local.startsWith('//'))return null;
    const dir=await realpath(local);
    const exact=repos.find(r=>path.relative(r.root,dir)==='');
    if(exact)return exact.id;
    // Do not silently select a parent repository when the project is a
    // nested checkout that hasn't been added to the panel.
    if(!repos.some(r=>{
      const rel=path.relative(r.root,dir);
      return rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);
    }))return null;
    const top=await rootOf(dir);
    return repos.find(r=>path.relative(r.root,top)==='')?.id??null;
  } catch {
    // Old Node, changed desktop schema, missing/ephemeral thread or offline folder.
    return null;
  }
}
