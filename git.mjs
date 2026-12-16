import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { delimiter, isAbsolute, join, relative } from 'node:path';

// Resolve once outside the repository. A checkout may itself contain a git.exe.
const binary = process.platform === 'win32' ? 'git.exe' : 'git';
const executable = (process.env.PATH || '').split(delimiter).filter(isAbsolute)
  .map(dir => join(dir, binary)).find(file => existsSync(file));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
Object.assign(env, {
  GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never', GIT_OPTIONAL_LOCKS: '0',
  GIT_EDITOR: 'false', GIT_SEQUENCE_EDITOR: 'false',
});

export async function git(root, args, { input, ok = [0], maxBytes = 64 * 1024 * 1024 } = {}) {
  if (!executable) throw new Error('找不到 Git，请将 Git 添加到 PATH 后重新启动。');
  const flags = ['--no-pager', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false'];
  return new Promise((resolve, reject) => {
    const proc = execFile(executable, [...flags, ...args], {
      cwd: root, env, windowsHide: true, encoding: 'buffer', maxBuffer: maxBytes, timeout: 60_000,
    }, (error, out, err) => {
      if (!error || ok.includes(error.code)) return resolve(out);
      if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return reject(new Error('Git 输出过大，请缩小查看范围。'));
      if (error.killed) return reject(new Error('Git 操作超时，请刷新并核对仓库状态。'));
      reject(new Error(err.toString().trim().slice(-4096) || out.toString().trim().slice(-4096) || 'Git 操作失败。'));
    });
    // Git may exit before consuming stdin, e.g. if a commit lock already exists.
    proc.stdin.on('error', error => { if (error.code !== 'EPIPE') reject(error); });
    proc.stdin.end(input);
  });
}

export async function status(root) {
  const [raw, index] = await Promise.all([
    git(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--renames']),
    git(root, ['ls-files', '--stage', '-z']),
  ]);
  const indexId = createHash('sha256').update(index).digest('hex');
  const result = { branch: '', head: '', upstream: '', ahead: 0, behind: 0, entries: [], indexId };
  const records = raw.toString().split('\0');
  const deletions = new Map();
  for (let i = 0; i < records.length; ++i) {
    const row = records[i];
    if (!row) continue;
    if (row.startsWith('# ')) {
      const [, key, value, minus] = row.split(' ');
      if (key === 'branch.oid') result.head = value === '(initial)' ? '' : value;
      if (key === 'branch.head') result.branch = value;
      if (key === 'branch.upstream') result.upstream = value;
      if (key === 'branch.ab') { result.ahead = Number(value); result.behind = Math.abs(Number(minus)); }
      continue;
    }
    if (row.startsWith('? ')) {
      // An index deletion and an untracked replacement may share the same path.
      const path = row.slice(2);
      const deleted = deletions.get(path);
      if (deleted) deleted.y = '?';
      else result.entries.push({ path, x: '?', y: '?', conflict: false });
      continue;
    }
    // v2 records have fixed metadata followed by the literal, unquoted filename.
    const fields = { '1': 8, '2': 9, u: 10 }[row[0]];
    if (!fields) throw new Error('无法识别 Git 状态。');
    let start = 0;
    for (let n = 0; n < fields; ++n) start = row.indexOf(' ', start) + 1;
    const [x, y] = row.slice(2, 4).replaceAll('.', ' ');
    const entry = { path: row.slice(start), x, y, conflict: row[0] === 'u' };
    if (row[0] === '2') entry.oldPath = records[++i];
    if (row[5] === 'S') entry.submodule = true;
    if (x === 'D' && !entry.conflict) deletions.set(entry.path, entry);
    result.entries.push(entry);
  }
  if (result.branch === '(detached)') result.branch = 'HEAD (' + result.head.slice(0, 7) + ')';
  return result;
}

const staged = entry => !entry.conflict && ![' ', '?'].includes(entry.x);

export async function mutate(root, { action, path, message, indexId, head, branch }, verifyDiscard) {
  const top = (await git(root, ['rev-parse', '--show-toplevel'])).toString().replace(/\r?\n$/, '');
  if (relative(await realpath(root), await realpath(top))) throw new Error('请从仓库根目录操作。');
  const current = await status(root);
  const entry = current.entries.find(item => item.path === path);
  if (current.entries.some(item => item.conflict) && ['stageAll', 'unstageAll', 'commit'].includes(action))
    throw new Error('请先逐个解决冲突并暂存。');
  switch (action) {
    case 'stage':
    case 'stageAll': {
      const all = action === 'stageAll';
      if (!all && (!entry || entry.y === ' ')) throw new Error('未找到待暂存的更改，请刷新。');
      const paths = all ? ['.'] : entry.y === 'R' ? [entry.oldPath, path] : [path];
      await git(root, ['add', '-A', '--', ...paths]);
      return;
    }
    case 'unstage':
    case 'unstageAll': {
      const all = action === 'unstageAll';
      if (!all && (!entry || !staged(entry))) throw new Error('未找到已暂存的更改，请刷新。');
      if (all && !current.entries.some(staged)) return;
      const paths = all ? ['.'] : entry.x === 'R' ? [entry.oldPath, path] : [path];
      // No HEAD on a new branch. Remove only index entries, preserving working files.
      const cmd = current.head ? ['restore', '--staged'] : ['rm', '--cached', '-rf'];
      await git(root, [...cmd, '--', ...paths]);
      return;
    }
    case 'discard':
      if (!entry || entry.conflict || entry.submodule || !['M', 'D', 'T'].includes(entry.y))
        throw new Error('只能还原已跟踪文件的未暂存更改。');
      if (typeof verifyDiscard !== 'function') throw new Error('缺少还原确认，请重新查看差异。');
      if (entry.y === 'D') {
        // A directory replacing the deleted file must never be overwritten.
        const found = await lstat(join(root, path)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        if (found) throw new Error('该路径已被占用，请先检查工作区。');
      }
      await verifyDiscard(entry, current.indexId);
      await git(root, ['restore', '--worktree', '--', path]);
      return;
    case 'commit':
      if (typeof message !== 'string' || !message.trim() || message.includes('\0')) throw new Error('请输入有效的提交信息。');
      if (head !== current.head || indexId !== current.indexId || (branch !== undefined && branch !== current.branch))
        throw new Error('分支、当前提交或暂存区已变化，请刷新并重新确认。');
      if (!current.entries.some(staged)) throw new Error('请先暂存要提交的更改。');
      return (await git(root, ['commit', '--cleanup=whitespace', '-F', '-'], { input: message })).toString().trim();
    default:
      throw new Error('不支持此 Git 操作。');
  }
}
