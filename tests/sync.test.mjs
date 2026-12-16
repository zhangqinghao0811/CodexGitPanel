import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { git, mutate, status } from '../git.mjs';

// A slash in the remote's name and different local and upstream branches catch
// implementations that split "Gitea/team/release/v1" or rely on push.default.
const remote = 'Gitea/team', target = 'release/v1';
async function fixture(t) {
  const parent = await realpath(tmpdir());
  const temp = await mkdtemp(join(parent, 'panel-sync-'));
  t.after(async () => {
    const dir = await realpath(temp);
    assert.equal(dirname(dir), parent);
    assert.match(basename(dir), /^panel-sync-[a-z0-9]+$/i);
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const bare = join(temp, '远端.git'), root = join(temp, '本地 项目'), peer = join(temp, 'peer');
  const command = dir => async (...args) => (await git(dir, [
    '-c', 'user.name=Panel Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=disabled-hooks', ...args
  ])).toString().trim();
  const run = command(root), other = command(peer), server = command(bare);
  const commit = async (dir, value) => {
    await writeFile(join(dir, 'tracked'), value);
    await command(dir)('add', 'tracked');
    await command(dir)('commit', '-m', value);
    return command(dir)('rev-parse', 'HEAD');
  };
  await git(temp, ['init', '--bare', '--initial-branch=' + target, bare]);
  await git(temp, ['init', '--initial-branch=本地', root]);
  await server('config', 'core.hooksPath', 'disabled-hooks');
  await run('config', 'core.hooksPath', 'disabled-hooks');
  const initial = await commit(root, 'base');
  await run('remote', 'add', remote, bare);
  await run('push', '-u', remote, 'HEAD:refs/heads/' + target);
  await git(temp, ['clone', bare, peer]);
  const advance = async () => {
    const oid = await commit(peer, 'remote');
    await other('push', 'origin', 'HEAD:refs/heads/' + target);
    return oid;
  };
  const state = () => status(root);
  const sync = async (action, snapshot) => mutate(root, { ...(snapshot || await state()), action });
  return { root, run, other, server, initial, state, sync, advance, localCommit: () => commit(root, 'local') };
}

test('push uses only the selected upstream and committed HEAD even with other push defaults', async t => {
  const { run, root, localCommit, state, sync, server } = await fixture(t);
  const head = await localCommit();
  await run('config', 'push.followTags', 'true');
  await run('config', 'remote.' + remote + '.push', 'HEAD:refs/heads/unrelated');
  await run('tag', '-a', 'local-tag', '-m', 'local only');
  await writeFile(join(root, 'tracked'), 'staged');
  await run('add', 'tracked');
  const before = await state();
  assert.equal(before.upstream, remote + '/' + target);
  assert.equal(before.ahead, 1);
  assert.match(await sync('push', before), /推送完成/);
  assert.equal(await server('for-each-ref', '--format=%(objectname) %(refname)'), head + ' refs/heads/' + target);
  const after = await state();
  assert.equal(after.ahead, 0);
  assert.equal(after.indexId, before.indexId);
  assert.equal(await run('show', ':tracked'), 'staged');
});

test('pull fast-forwards only the upstream, keeps unrelated edits and skips unrelated refs', async t => {
  const { run, root, other, advance, state, sync } = await fixture(t);
  const expected = await advance();
  await other('push', 'origin', 'HEAD:refs/heads/another');
  await writeFile(join(root, 'local-only'), 'draft');
  assert.match(await sync('pull'), /已快进/);
  assert.equal((await state()).head, expected);
  assert.equal(await readFile(join(root, 'tracked'), 'utf8'), 'remote');
  assert.equal(await readFile(join(root, 'local-only'), 'utf8'), 'draft');
  assert.equal(await run('for-each-ref', '--format=%(refname)', 'refs/remotes'), 'refs/remotes/' + remote + '/' + target);
  assert.match(await sync('pull'), /已包含/);
});

test('diverged branches cannot be force-pushed, rebased or merged by the panel', async t => {
  const { root, run, advance, localCommit, state, sync, server } = await fixture(t);
  const theirs = await advance(), ours = await localCommit();
  await run('config', 'pull.rebase', 'true');
  await assert.rejects(sync('push'), /远端|推送/);
  await assert.rejects(sync('pull'), /已分叉/);
  assert.equal(await server('rev-parse', 'refs/heads/' + target), theirs);
  const { head, ahead, behind } = await state();
  assert.deepEqual([head, ahead, behind], [ours, 1, 1]);
  await git(root, ['-c', 'user.name=Panel Test', '-c', 'user.email=test@example.invalid',
    'merge', '--no-edit', 'refs/remotes/' + remote + '/' + target], { ok: [1] });
  await assert.rejects(sync('pull'), /冲突/);
  await assert.rejects(sync('push'), /冲突/);
});

test('pull does not stash or overwrite local edits even when merge.autostash is configured', async t => {
  const { run, root, advance, initial, state, sync } = await fixture(t);
  await advance();
  await run('config', 'merge.autostash', 'true');
  await writeFile(join(root, 'tracked'), 'work in progress');
  await assert.rejects(sync('pull'), /快进/);
  assert.equal((await state()).head, initial);
  assert.equal(await readFile(join(root, 'tracked'), 'utf8'), 'work in progress');
  assert.equal(await run('stash', 'list'), '');
});

test('sync rejects stale snapshots, detached HEAD, absent upstream and multiple push URLs', async t => {
  const { run, state, sync } = await fixture(t);
  const before = await state();
  for (const key of ['branch', 'head', 'indexId', 'upstream']) {
    await assert.rejects(sync('push', { ...before, [key]: 'stale' }), /已变化/);
  }
  await run('remote', 'set-url', remote, '../private-path-do-not-show');
  await assert.rejects(sync('pull'), error => /拉取失败/.test(error.message) && !error.message.includes('private-path'));
  await run('remote', 'set-url', '--add', remote, '../another-local-path');
  await assert.rejects(sync('push'), /一个目标地址/);
  await run('branch', '--unset-upstream');
  await assert.rejects(sync('pull'), /没有上游/);
  await run('switch', '--detach');
  await assert.rejects(sync('push'), /本地分支/);
});
