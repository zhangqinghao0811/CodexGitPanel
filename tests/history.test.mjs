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
  assert.deepEqual(initial.parents, [])
  assert.ok(initial.refs.includes('HEAD -> main'))
  assert.deepEqual((await commitFiles(root, initial.oid)).files, [{ path: '棋盘 1.txt', status: 'A' }])

  await run('switch', '-c', 'change')
  await run('mv', '棋盘 1.txt', '棋盘 2.txt')
  await run('commit', '-m', '重命名 <b>原文</b>')
  const rename = (await history(root)).commits[0]
  assert.equal(rename.subject, '重命名 <b>原文</b>')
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
