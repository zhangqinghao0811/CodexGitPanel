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

function checkSync(snapshot, current) {
  if (!current.head || current.branch.startsWith('HEAD (')) throw new Error('请先切换到已有提交的本地分支。');
  if (!current.upstream) throw new Error('当前分支没有上游，请先在 Git 中设置远端跟踪分支。');
  if (current.entries.some(entry => entry.conflict)) throw new Error('请先解决冲突，再推送或拉取。');
  if (['branch', 'head', 'indexId', 'upstream'].some(key => snapshot[key] !== current[key]))
    throw new Error('分支、当前提交、暂存区或上游已变化，请刷新并重新确认。');
}

// Never take a remote, URL or refspec from the UI. Remote names can contain
// slashes and the tracked branch can have a different name from the local one.
async function syncBranch(root, snapshot, current) {
  checkSync(snapshot, current);
  const push = snapshot.action === 'push';
  const label = push ? '推送' : '拉取';
  // Git diagnostics can contain credentials, URLs and arbitrary remote output.
  const run = async (args, fallback) => {
    try { return (await git(root, args)).toString().trim(); }
    catch (error) {
      if (/超时|timed out/i.test(error.message)) throw new Error(label + '超时，请刷新后核对远端状态。');
      if (/non-fast-forward|fetch first/i.test(error.message))
        throw new Error('远端有新的提交，请先拉取并处理分支差异。');
      if (/authentication failed|permission denied|access denied|401|403/i.test(error.message))
        throw new Error(label + '失败，请检查 Git 凭据和仓库权限。');
      throw new Error(fallback || label + '失败，请检查远端配置、网络和仓库权限。');
    }
  };
  const local = 'refs/heads/' + current.branch;
  const format = '%(refname)%00%(objectname)%00%(upstream:short)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)';
  const [ref, oid, upstream, remote, target, tracking] = (await run(['for-each-ref', '--format=' + format, local])).split('\0');
  if (ref !== local || oid !== current.head || upstream !== current.upstream)
    throw new Error('当前分支或上游已变化，请刷新后重试。');
  if (!remote || remote === '.' || !target?.startsWith('refs/heads/') || !tracking?.startsWith('refs/remotes/'))
    throw new Error('上游必须是已配置的远端分支。');
  const urls = await run(['remote', 'get-url', ...(push ? ['--push'] : []), '--all', '--', remote]);
  if (!urls || urls.includes('\n')) throw new Error('请先确认该远端只有一个目标地址。');

  if (push) {
    // Pin the reviewed commit even if HEAD moves during negotiation.
    await run(['-c', 'remote.' + remote + '.mirror=false', 'push', '--no-follow-tags', '--no-recurse-submodules',
      '--', remote, oid + ':' + target]);
    return '推送完成';
  }

  await run(['fetch', '--no-tags', '--no-prune', '--no-prune-tags', '--no-recurse-submodules',
    '--refmap=', '--', remote, target + ':' + tracking]);
  const fetched = await run(['rev-parse', '--verify', tracking + '^{commit}']);
  const updated = await status(root);
  checkSync(snapshot, updated);
  if (updated.ahead && updated.behind) throw new Error('本地和远端已分叉，无法快进。请在 Git 中合并或变基后重试。');
  await run(['merge', '--ff-only', '--no-squash', '--no-autostash', '--no-overwrite-ignore', fetched],
    '无法快进，请检查本地更改是否会被覆盖，或分支是否已分叉。');
  return updated.behind ? '已快进到远端最新提交' : '拉取完成，当前分支已包含远端提交';
}

export async function mutate(root, payload, verifyDiscard) {
  const { action, path, message, indexId, head, branch } = payload;
  const top = (await git(root, ['rev-parse', '--show-toplevel'])).toString().replace(/\r?\n$/, '');
  if (relative(await realpath(root), await realpath(top))) throw new Error('请从仓库根目录操作。');
  const current = await status(root);
  const entry = current.entries.find(item => item.path === path);
  if (current.entries.some(item => item.conflict) && ['stageAll', 'unstageAll', 'commit'].includes(action))
    throw new Error('请先逐个解决冲突并暂存。');
  switch (action) {
    case 'pull':
    case 'push':
      return syncBranch(root, payload, current);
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
