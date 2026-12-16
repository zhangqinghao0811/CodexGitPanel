import {StringDecoder} from 'node:string_decoder';
import {createHash} from 'node:crypto';
import {lstat, readFile, realpath} from 'node:fs/promises';
import path from 'node:path';
import {git, status} from './git.mjs';
import {commitFiles} from './history.mjs';

const patchLimit = 256 * 1024;
const hash = buf => createHash('sha256').update(buf).digest('hex');
function within(root, file) {
  const relative = path.relative(root, file);
  return relative && relative !== '..' && !relative.startsWith('..'+path.sep) && !path.isAbsolute(relative);
}
async function workFile(root, filename) {
  const file = path.resolve(root, filename);
  if (!within(root,file) || !within(root,await realpath(file))) throw Error('该路径指向仓库外部，无法预览或还原。');
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw Error('此文件类型仅支持 Git 操作。');
  if (info.size > 16*1024*1024) throw Error('文件大于 16 MB，请在编辑器中查看。');
  return readFile(file);
}

// Use the raw worktree bytes as well as Git's index fingerprint. CRLF filters
// and binary diffs can otherwise hide changes made after the user confirmed.
export async function fingerprint(root, entry, indexId) {
  const bytes = entry.y === 'D' ? 'deleted' : hash(await workFile(root, entry.path));
  return hash(JSON.stringify([entry.path,entry.y,indexId,bytes]));
}

export async function difference(root, {path:filename,scope,oid}) {
  if (typeof filename !== 'string') throw Error('未指定文件。');
  const args=['diff','--no-color','--no-ext-diff','--no-textconv','--no-relative','--unified=3','--find-renames'];
  let entry, guard, data, message;
  if (scope === 'history') {
    const {files,commit} = await commitFiles(root,oid);
    entry = files.find(e=>e.path===filename);
    if (!entry) throw Error('未找到提交中的文件。');
    if (commit.parents.length) args.push(commit.parents[0],oid);
    else args.splice(0,1,'diff-tree','--root','--no-commit-id','-r','-p',oid);
  } else {
    const current = await status(root);
    entry = current.entries.find(e=>e.path===filename);
    if (!entry) throw Error('文件状态已更改，请刷新。');
    if (scope==='staged' && !entry.conflict && ![' ','?'].includes(entry.x)) args.push('--cached');
    else if (scope==='working' && (entry.y!==' ' || entry.conflict)) {
      if (entry.conflict) args.push('--ours');
      else if (entry.y==='?') {
        const bytes=await workFile(root,filename);
        if (bytes.includes(0)) return {path:filename,patch:'',binary:true,truncated:false};
        const str=bytes.subarray(0,patchLimit+1).toString('utf8');
        const lines=str.replace(/\n$/,'').split('\n',3201);
        data=bytes.length ? Buffer.from('@@ -0,0 +1,'+lines.length+' @@\n+'+lines.join('\n+')+'\n'+(str.endsWith('\n')?'':'\\ No newline at end of file\n')) : Buffer.alloc(0);
        message='新增空文件';
      } else if (!entry.conflict && !entry.submodule && ['M','D'].includes(entry.y)) {
        guard=await fingerprint(root,entry,current.indexId).catch(()=>undefined);
      }
    } else throw Error('文件已不在该分组，请刷新。');
  }
  if (!data) {
    args.push('--');
    if (scope!=='working' && entry.oldPath) args.push(entry.oldPath);
    args.push(filename);
    data=await git(root,args,{maxBytes:32*1024*1024});
  }
  const body=data.length>patchLimit ? new StringDecoder('utf8').write(data.subarray(0,patchLimit)) : data.toString('utf8');
  const lines=body.split('\n',3201);
  const truncated=data.length>patchLimit || lines.length>3200;
  const binary= /^Binary files .* differ\r?$/m.test(body) || /^GIT binary patch$/m.test(body);
  return {path:filename,oldPath:entry.oldPath,guard,patch:lines.slice(0,3200).join('\n'),binary,truncated,
    message:body ? undefined : message || '没有可显示的文本差异'};
}
