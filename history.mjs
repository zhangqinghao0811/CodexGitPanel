import { git } from './git.mjs'

const OID = /^(?:[\da-f]{40}|[\da-f]{64})$/

export async function history(root) {
  const head = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { ok: [0, 1] })).toString().trim()
  if (!head) return { commits: [] }
  const log = await git(root, [
    'log', '--max-count=60', '--topo-order', '--no-color', '--no-notes', '--no-show-signature',
    '--decorate=short', '--encoding=UTF-8', '-z', '--format=%H%x00%P%x00%at%x00%an%x00%s%x00%D', head, '--'
  ])
  const fields = log.toString().split('\0')
  const commits = []
  for (let i = 0; i + 5 < fields.length; i += 6) {
    const [oid, parents, time, author, subject, refs] = fields.slice(i, i + 6)
    commits.push({ oid, parents: parents ? parents.split(' ') : [], time: Number(time), author,
      subject, refs: refs ? refs.split(', ') : [] })
  }
  return { commits }
}

// Only accept a full object ID from this repository’s currently displayed history.
export async function requireCommit(root, oid) {
  if (typeof oid !== 'string' || !OID.test(oid)) throw new Error('提交 ID 无效')
  const commit = (await history(root)).commits.find(c => c.oid === oid)
  if (!commit) throw new Error('提交不在当前分支的最近记录中，请刷新后重试')
  return commit
}

export async function commitFiles(root, oid) {
  const commit = await requireCommit(root, oid)
  const out = await git(root, [
    'diff-tree', '--no-commit-id', '--name-status', '--no-ext-diff', '--no-textconv', '-r', '-z', '-M', '-l200',
    commit.parents[0] || '--root', oid, '--'
  ])
  const fields = out.toString().split('\0')
  const files = []
  for (let i = 0; i < fields.length && fields[i];) {
    const status = fields[i++][0]
    const path = fields[i++]
    if (status === 'R' || status === 'C') files.push({ status, oldPath: path, path: fields[i++] })
    else files.push({ status, path })
  }
  return { files, commit }
}
