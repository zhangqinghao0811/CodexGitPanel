import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { git, mutate, status } from '../git.mjs';

async function fixture(t) {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, 'codex-scm-tests-'));
  t.after(async () => {
    const target = await realpath(root);
    assert.equal(dirname(target), parent);
    assert.match(basename(target), /^codex-scm-tests-[A-Za-z0-9]+$/);
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
  });
  const run = (...args) => git(root, args);
  const write = (path, value) => writeFile(join(root, path), value);
  const read = path => readFile(join(root, path), 'utf8');
  const act = (action, path, verify) => mutate(root, { action, path }, verify);
  const state = () => status(root);
  const commit = async (message = '初始版本', snapshot) => {
    const { head, indexId } = snapshot || await state();
    return mutate(root, { action: 'commit', head, indexId, message });
  };
  await run('init', '--quiet', '--initial-branch=main');
  await run('config', 'user.name', 'SCM Test');
  await run('config', 'user.email', 'tests@example.invalid');
  await run('config', 'commit.gpgsign', 'false');
  await run('config', 'core.autocrlf', 'false');
  return { root, run, write, read, act, state, commit };
}

test('initial branch, literal pathspecs, Unicode, staged and unstaged forms', async t => {
  const { write, read, act, state, commit, run } = await fixture(t);
  const name = '-[ab] 名字.txt';
  const other = '-a 名字.txt';
  assert.equal((await state()).head, '');
  await write(name, 'first');
  await write(other, 'other');
  await act('stage', name);
  await write(name, 'second');
  const { entries } = await state();
  assert.deepEqual(entries.find(item => item.path === name), { path: name, x: 'A', y: 'M', conflict: false });
  assert.equal(entries.find(item => item.path === other).x, '?');
  await act('unstage', name);
  assert.equal(await read(name), 'second');
  await act('stageAll');
  await act('unstageAll');
  assert.ok((await state()).entries.every(item => item.y === '?'));
  await act('stage', name);
  await write(name, 'keep this outside commit');
  await commit('提交中文\n\n#保留正文');
  assert.equal((await run('log', '-1', '--format=%B')).toString().trim(), '提交中文\n\n#保留正文');
  assert.equal((await run('show', 'HEAD:' + name)).toString(), 'second');
  assert.equal((await state()).branch, 'main');
  await assert.rejects(commit(), /先暂存/);
});

test('stale commit guard, rename, deletion, single and batch unstage', async t => {
  const { root, write, read, act, state, commit } = await fixture(t);
  await write('old', 'rename');
  await write('d', 'delete');
  await act('stageAll');
  const snapshot = await state();
  await commit();
  await rename(join(root, 'old'), join(root, '新 文件'));
  await unlink(join(root, 'd'));
  await act('stageAll');
  const entries = (await state()).entries;
  assert.equal(entries.find(item => item.x === 'R').oldPath, 'old');
  assert.equal(entries.find(item => item.x === 'D').path, 'd');
  await assert.rejects(commit('reject stale HEAD', { ...await state(), head: snapshot.head }), /已变化/);
  const newer = await state();
  await act('unstage', '新 文件');
  await assert.rejects(commit('reject stale index', newer), /已变化/);
  assert.equal((await state()).entries.find(item => item.path === 'old').y, 'D');
  await act('unstageAll');
  assert.equal(await read('新 文件'), 'rename');
  await act('discard', 'd', async entry => assert.equal(entry.y, 'D'));
  assert.equal(await read('d'), 'delete');
});

test('discard requires verified tracked unstaged path and restores index version', async t => {
  const { root, write, read, act, state, commit } = await fixture(t);
  await write('a', 'base');
  await act('stageAll');
  await commit();
  await write('a', 'index');
  await act('stage', 'a');
  await write('a', 'working');
  await write('b', 'untracked');
  await assert.rejects(act('discard', 'a'), /确认/);
  await assert.rejects(act('discard', 'a', async () => { throw Error('stale'); }), /stale/);
  await assert.rejects(act('discard', 'b', async () => {}), /已跟踪/);
  await assert.rejects(act('stage', '../a'), /未找到/);
  await assert.rejects(act('stage', '.'), /未找到/);
  await mkdir(join(root, 'nested'));
  await assert.rejects(mutate(join(root, 'nested'), { action: 'stageAll' }), /根目录/);
  assert.equal(await read('a'), 'working');
  await act('discard', 'a', async entry => assert.equal(entry.path, 'a'));
  assert.equal(await read('a'), 'index');
  assert.equal(await read('b'), 'untracked');
  assert.equal((await state()).entries.find(item => item.path === 'a').x, 'M');
});

test('conflicts appear once and require individual resolution', async t => {
  const { root, run, write, act, commit, state } = await fixture(t);
  await write('conflict', 'base');
  await act('stageAll');
  await commit();
  await run('switch', '-c', 'other');
  await write('conflict', 'theirs');
  await act('stageAll');
  await commit();
  await run('switch', 'main');
  await write('conflict', 'ours');
  await act('stageAll');
  await commit();
  await git(root, ['merge', 'other'], { ok: [1] });
  assert.deepEqual((await state()).entries, [{ path: 'conflict', x: 'U', y: 'U', conflict: true }]);
  await assert.rejects(act('stageAll'), /冲突/);
  await assert.rejects(commit(), /冲突/);
  await write('conflict', 'resolved');
  await act('stage', 'conflict');
  await commit('合并');
  assert.deepEqual((await state()).entries, []);
});

test('deleted index file with untracked replacement, stale branch and occupied path guards', async t => {
  const { root, write, act, state, commit } = await fixture(t);
  await write('file', 'base');
  await act('stageAll');
  await commit();
  await unlink(join(root, 'file'));
  await act('stage', 'file');
  await write('file', 'replacement');
  assert.deepEqual((await state()).entries, [{ path: 'file', x: 'D', y: '?', conflict: false }]);
  await act('stage', 'file');
  const { branch, head, indexId } = await state();
  await assert.rejects(mutate(root, { action: 'commit', message: 'test', head, indexId, branch: branch + '2' }), /分支/);
  await unlink(join(root, 'file'));
  await mkdir(join(root, 'file'));
  await assert.rejects(act('discard', 'file', async () => {}), /占用/);
});
