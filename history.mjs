import { git } from './git.mjs'

const OID = /^(?:[\da-f]{40}|[\da-f]{64})$/

// Short decorations lose the distinction between e.g. a local branch called
// "team/topic" and the branch "topic" on the remote "team".
function decoration(ref, upstream) {
  const name = ref.replace(/^(HEAD -> |tag: )/, '')
  if (name.startsWith('refs/remotes/')) return { kind: 'remote', name: name.slice(13), upstream: name === upstream }
  if (name.startsWith('refs/tags/')) return { kind: 'tag', name: name.slice(10) }
  return { kind: 'local', name: name.replace(/^refs\/heads\//, ''), head: ref.startsWith('HEAD -> ') || ref === 'HEAD' }
}

export async function history(root) {
  const resolve = async (...args) => (await git(root, ['rev-parse', '--verify', '--quiet', ...args], { ok: [0, 1] })).toString().trim()
  const [head, upstream] = await Promise.all([resolve('HEAD^{commit}'), resolve('--symbolic-full-name', '@{upstream}')])
  if (!head) return { commits: [] }
  // Compare reachability, not row positions. The upstream tip may be ahead,
  // divergent, on a merged lane or outside the visible history.
  const compare = upstream.startsWith('refs/remotes/') ? upstream : '--remotes'
  const order = ['--max-count=60', '--topo-order']
  const [log, local] = await Promise.all([
    git(root, ['log', ...order, '--no-color', '--no-notes', '--no-show-signature', '--decorate=full',
      '--encoding=UTF-8', '-z', '--format=%H%x00%P%x00%at%x00%an%x00%s%x00%B%x00%D', head, '--']),
    git(root, ['rev-list', ...order, head, '--not', compare, '--'])
  ])
  const localOnly = new Set(local.toString().trim().split('\n'))
  const fields = log.toString().split('\0')
  const commits = []
  for (let i = 0; i + 6 < fields.length; i += 7) {
    const [oid, parents, time, author, subject, rawMessage, refs] = fields.slice(i, i + 7)
    // %s folds the first paragraph. Keep %B intact except for Git's final newline.
    const message = rawMessage.replace(/\r?\n$/, '')
    const decorations = refs ? refs.split(', ').map(ref => decoration(ref, upstream)) : []
    commits.push({ oid, parents: parents ? parents.split(' ') : [], time: Number(time), author,
      subject, message, shared: !localOnly.has(oid), decorations,
      refs: decorations.map(d => (d.kind === 'tag' ? 'tag: ' : d.head && d.name !== 'HEAD' ? 'HEAD -> ' : '') + d.name) })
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
