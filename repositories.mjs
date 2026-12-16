import {homedir} from 'node:os';
import path from 'node:path';
import {readFile, realpath, writeFile, rename, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {git} from './git.mjs';

export const dataDir = path.join(process.env.LOCALAPPDATA || path.join(homedir(),'.local','share'),'CodexGitPanel');
export const baseURL='http://127.0.0.1:17391';
const keyFor = file => process.platform==='win32' ? file.toLowerCase() : file;
export const idFor = root => createHash('sha256').update(keyFor(root)).digest('hex').slice(0,20);
export async function rootOf(input) {
  if (typeof input!=='string' || !path.isAbsolute(input) || input.startsWith('\\\\') || input.startsWith('//') || input.includes('\0'))
    throw Error('请填写本地 Git 仓库的绝对路径。');
  const folder=await realpath(input);
  if (!(await stat(folder)).isDirectory()) throw Error('请选择文件夹。');
  const top=(await git(folder,['rev-parse','--show-toplevel'])).toString().replace(/\r?\n$/,'');
  return realpath(top);
}

// Only import local paths explicitly marked trusted by Codex. Do not load plugins,
// global state, conversation history, or any project-specific config files.
export async function trustedFolders() {
  const result=[];
  const config=await readFile(path.join(process.env.CODEX_HOME || path.join(homedir(),'.codex'),'config.toml'),'utf8').catch(()=>'');
  let folder;
  for (const line of config.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      const m=line.match(/^\s*\[projects\.('([^']*)'|"(?:[^"\\]|\\.)*")\]\s*(?:#.*)?$/);
      folder=undefined;
      if (m) try { folder=m[2] || JSON.parse(m[1]); } catch {}
    } else if (folder && /^\s*trust_level\s*=\s*['"]trusted['"]\s*(?:#.*)?$/.test(line)) result.push(folder);
  }
  return result;
}
export async function repositories(dir=dataDir, discover=trustedFolders) {
  const config=path.join(dir,'repositories.json');
  const saved=JSON.parse(await readFile(config,'utf8').catch(e=>{ if (e.code==='ENOENT') return '[]'; throw e; }));
  const paths=new Map();
  const insert = root => {
    const id=idFor(root);
    const repo={id,root,name:path.basename(root)};
    paths.set(id,repo);
    return repo;
  };
  async function scan() {
    for (const candidate of new Set([...saved,...await discover()])) {
      if (paths.has(idFor(candidate))) continue;
      try { insert(await rootOf(candidate)); } catch {} // offline or non-Git project
    }
  }
  await scan();
  return {
    list:()=>Array.from(paths.values()),
    async refresh(){await scan();return this.list()},
    async add(folder) {
      const root=await rootOf(folder);
      if (!paths.has(idFor(root)) && !saved.includes(root)) {
        const tmp=config+'.tmp';
        await writeFile(tmp,JSON.stringify([...saved,root],null,2));
        await rename(tmp,config);
        saved.push(root);
      }
      return insert(root);
    },
    async get(id) {
      const repo=paths.get(id);
      if (!repo || keyFor(await rootOf(repo.root))!==keyFor(repo.root)) throw Error('仓库路径已变化，请重新选择。');
      return repo.root;
    }
  };
}
