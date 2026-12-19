import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../git.mjs'
import { history, commitFiles, requireCommit } from '../history.mjs'

test('history and changed files on a temporary repository with Unicode paths, rename and merge', async t => {
  const root = await mkdtemp(join(tmpdir(), 'scm-history-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const run = (...args) => git(root, ['-c', 'user.name=测试用户', '-c', 'user.email=scm@example.invalid',
    '-c', 'core.hooksPath=disabled-hooks', '-c', 'commit.gpgSign=false', ...args])
  await run('init', '--initial-branch=main')
  assert.deepEqual(await history(root), { commits: [] })
  for (const oid of ['--stat', 'HEAD', 'abcd', 'f'.repeat(40)]) {
    await assert.rejects(commitFiles(root, oid), /提交/)
  }

  await writeFile(join(root, '棋盘 1.txt'), 'line 1\n')
  await run('add', '--', '.')
  await run('commit', '-m', '初始版本')
  const initial = (await history(root)).commits[0]
  assert.equal(initial.author, '测试用户')
  assert.equal(initial.subject, '初始版本')
  assert.equal(initial.message, '初始版本')
  assert.deepEqual(initial.parents, [])
  assert.ok(initial.refs.includes('HEAD -> main'))
  assert.deepEqual((await commitFiles(root, initial.oid)).files, [{ path: '棋盘 1.txt', status: 'A' }])

  await run('switch', '-c', 'change')
  await run('mv', '棋盘 1.txt', '棋盘 2.txt')
  const message = '重命名 <b>原文</b>\n\n  第一段，保留缩进\n第二行 🐾\n\n' + '详细记录'.repeat(1000) + '\n\n最后一行'
  await run('commit', '-m', message)
  const rename = (await history(root)).commits[0]
  assert.equal(rename.subject, '重命名 <b>原文</b>')
  assert.equal(rename.message, message)
  assert.deepEqual(rename.parents, [initial.oid])
  await run('switch', 'main')
  // The object exists but is not reachable from this branch yet.
  await assert.rejects(requireCommit(root, rename.oid), /提交不在当前分支/)
  await run('merge', '--no-ff', 'change', '-m', '合并')
  const { commits } = await history(root)
  assert.equal(commits.length, 3)
  assert.deepEqual(commits[0].parents, [initial.oid, rename.oid])
  const { commit, files } = await commitFiles(root, commits[0].oid)
  assert.deepEqual(commit, commits[0])
  assert.deepEqual(files, [
    { path: '棋盘 2.txt', oldPath: '棋盘 1.txt', status: 'R' }
  ])
})

test('history separates nested local branches, remote aliases and tags, using the actual upstream', async t => {
  const root = await mkdtemp(join(tmpdir(), 'scm-refs-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const run = (...args) => git(root, ['-c', 'user.name=测试用户', '-c', 'user.email=scm@example.invalid',
    '-c', 'core.hooksPath=disabled-hooks', '-c', 'commit.gpgSign=false', ...args])
  await run('init', '--initial-branch=main')
  await run('commit', '--allow-empty', '-m', '已推送')
  assert.equal((await history(root)).commits[0].shared, false)
  // Build local tracking refs directly. No remote transport is used.
  await run('remote', 'add', 'Gitea', './unused.git')
  await run('update-ref', 'refs/remotes/Gitea/main', 'HEAD')
  await run('symbolic-ref', 'refs/remotes/Gitea/HEAD', 'refs/remotes/Gitea/main')
  await run('branch', '--set-upstream-to=Gitea/main', 'main')
  await run('branch', 'feature/ui')
  await run('tag', 'v1')
  const synced = (await history(root)).commits[0]
  assert.equal(synced.shared, true)
  assert.ok(synced.refs.includes('HEAD -> main'))
  assert.ok(synced.refs.includes('tag: v1'))
  assert.ok(synced.refs.includes('Gitea/main'))
  const find = name => synced.decorations.find(ref => ref.name === name)
  assert.equal(find('main').head, true)
  assert.equal(find('feature/ui').kind, 'local')
  assert.equal(find('v1').kind, 'tag')
  assert.equal(find('Gitea/main').kind, 'remote')
  assert.equal(find('Gitea/main').upstream, true)
  assert.equal(find('Gitea/HEAD').upstream, false)

  await run('commit', '--allow-empty', '-m', '本地更改')
  await run('update-ref', 'refs/remotes/Gitea/other', 'HEAD')
  assert.deepEqual((await history(root)).commits.map(c => c.shared), [false, true])
  await run('update-ref', 'refs/remotes/Gitea/main', 'HEAD')
  assert.deepEqual((await history(root)).commits.map(c => c.shared), [true, true])
})
