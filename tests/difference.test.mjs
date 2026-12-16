import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, realpath, rm, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import {git, status} from '../git.mjs';
import {difference, fingerprint} from '../diff.mjs';

async function repo(t) {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, 'scm-difference-'));
  t.after(async () => {
    const target = await realpath(root);
    assert.equal(target, root);
    assert.equal(dirname(target), parent);
    assert.match(basename(target), /^scm-difference-[a-zA-Z0-9]+$/);
    await rm(target, {recursive: true, force: true, maxRetries: 3});
  });
  const run = (...args) => git(root, ['-c', 'user.name=测试', '-c', 'user.email=scm@example.invalid',
    '-c', 'core.hooksPath=disabled-hooks', '-c', 'commit.gpgSign=false', ...args]);
  await run('init', '--quiet', '--initial-branch=main');
  await run('config', 'core.autocrlf', 'false');
  const write = (path, data) => writeFile(join(root, path), data);
  const diff = (path, scope = 'working', oid) => difference(root, {path, scope, oid});
  const commit = async () => {
    await run('add', '-A', '--', '.');
    await run('commit', '-qm', '测试');
    return (await run('rev-parse', 'HEAD')).toString().trim();
  };
  return {root, run, write, diff, commit};
}

test('untracked text, empty and binary files are read-only previews of listed paths', async t => {
  const {write, diff} = await repo(t);
  const name = '-[ab] 新牌.gd';
  await write(name, '第一行\n\n\tprint("♠")\n');
  await write('empty.txt', '');
  await write('贴图.bin', Buffer.from([0, 4, 255]));
  const text = await diff(name);
  assert.equal(text.path, name);
  assert.match(text.patch, /\+第一行\n\+\n\+\tprint\("♠"\)/);
  assert.equal(text.guard, undefined);
  assert.equal(text.truncated, false);
  assert.doesNotMatch(text.patch, /No newline/);
  await write(name, '无换行');
  assert.match((await diff(name)).patch, /\+无换行\n\\ No newline at end of file/);
  const empty = await diff('empty.txt');
  assert.equal(empty.patch, '');
  assert.match(empty.message, /空文件/);
  const binary = await diff('贴图.bin');
  assert.equal(binary.binary, true);
  assert.equal(binary.patch, '');
  assert.equal(binary.guard, undefined);
  await assert.rejects(diff(name, 'staged'));
  await assert.rejects(diff(name, 'invalid'));
  await assert.rejects(diff('../file'));
  await assert.rejects(diff('.git/config'));
});

test('staged and working previews isolate the literal path, the index and subsequent edits', async t => {
  const {root, write, run, diff, commit} = await repo(t);
  const name = '-[ab] 牌.txt';
  const other = '-a 牌.txt';
  await write(name, '基础\n');
  await write(other, '无关\n');
  await commit();
  await write(name, '暂存\n');
  await write(other, '另一份\n');
  await run('add', '-A', '--', '.');
  await write(name, '工作区\n');
  await write(other, '干扰\n');
  const staged = await diff(name, 'staged');
  assert.match(staged.patch, /-基础\n\+暂存/);
  assert.doesNotMatch(staged.patch, /工作区|无关|另一份/);
  assert.equal(staged.guard, undefined);
  const working = await diff(name);
  assert.match(working.patch, /-暂存\n\+工作区/);
  assert.doesNotMatch(working.patch, /基础|另一份|干扰/);
  assert.ok(working.guard);
  await unlink(join(root, name));
  const deleted = await diff(name);
  assert.match(deleted.patch, /deleted file mode/);
  assert.match(deleted.patch, /-暂存/);
  assert.ok(deleted.guard && deleted.guard !== working.guard);
});

test('root commit, staged rename, historical rename and subsequent edits use the requested revision', async t => {
  const {write, run, diff, commit} = await repo(t);
  const old = '早期名字.txt', name = '新 名字.txt';
  await write(old, '初版\n');
  const initial = await commit();
  await run('mv', '--', old, name);
  const staged = await diff(name, 'staged');
  assert.equal(staged.oldPath, old);
  assert.match(staged.patch, /rename from /);
  const moved = await commit();
  await write(name, '改版\n');
  const edited = await commit();
  await write(name, '未提交\n');
  const root = await diff(old, 'history', initial);
  assert.match(root.patch, /new file mode/);
  assert.match(root.patch, /\+初版/);
  const rename = await diff(name, 'history', moved);
  assert.equal(rename.oldPath, old);
  assert.match(rename.patch, /rename to /);
  const history = await diff(name, 'history', edited);
  assert.match(history.patch, /-初版\n\+改版/);
  assert.doesNotMatch(history.patch, /未提交/);
  assert.equal(history.guard, undefined);
  await assert.rejects(diff(name, 'history', initial));
  await assert.rejects(diff(name, 'history', 'HEAD'));
});

test('binary previews tie discard confirmation to exact bytes and the index', async t => {
  const {root, write, run, diff, commit} = await repo(t);
  const name = 'binary.bin';
  await write(name, Buffer.from([0, 1]));
  await commit();
  await write(name, Buffer.from([0, 2, 3]));
  const first = await diff(name);
  assert.equal(first.binary, true);
  assert.ok(first.guard);
  const {entries, indexId} = await status(root);
  assert.equal(await fingerprint(root, entries[0], indexId), first.guard);
  await write(name, Buffer.from([0, 2, 4]));
  const second = await fingerprint(root, entries[0], indexId);
  assert.notEqual(first.guard, second);
  await write('another.txt', 'new file\n');
  await run('add', '--', 'another.txt');
  assert.notEqual(await fingerprint(root, entries[0], (await status(root)).indexId), second);
});

test('conflicts preview against our side using ordinary hunks without a discard guard', async t => {
  const {root, write, run, diff, commit} = await repo(t);
  const name = 'collide.txt';
  await write(name, 'base\n');
  await commit();
  await run('switch', '-c', 'other');
  await write(name, 'theirs\n');
  await commit();
  await run('switch', 'main');
  await write(name, 'ours\n');
  await commit();
  await git(root, ['-c', 'user.name=测试', '-c', 'user.email=scm@example.invalid',
    '-c', 'core.hooksPath=disabled-hooks', 'merge', 'other'], {ok: [1]});
  const view = await diff(name);
  assert.match(view.patch, /^@@ -/m);
  assert.match(view.patch, /^\+theirs$/m);
  assert.equal(view.guard, undefined);
  await assert.rejects(diff(name, 'staged'));
});

test('line limit and byte limit prevent huge previews independently', async t => {
  const {write, diff} = await repo(t);
  await write('many.txt', '行\n'.repeat(5000));
  await write('wide.txt', 'x'.repeat(300 * 1024));
  const many = await diff('many.txt');
  const wide = await diff('wide.txt');
  assert.equal(many.truncated, true);
  assert.ok(many.patch.length > 0 && many.patch.split('\n').length <= 3200);
  assert.equal(wide.truncated, true);
  assert.ok(wide.patch.length > 0 && Buffer.byteLength(wide.patch) <= 256 * 1024);
});
