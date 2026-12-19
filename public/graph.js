// Traverse children before their parents. A lane tracks the next commit we expect to
// encounter on a branch. Joins remove a lane and merges introduce additional lanes.
function lanesFor(commits) {
  let lanes = [], width = 1
  const rows = commits.map(commit => {
    const incoming = lanes
    const index = incoming.findIndex(l => l.oid === commit.oid)
    const col = index < 0 ? incoming.length : index
    // A line keeps the child's color until it reaches the parent node. The
    // first shared node then switches the outgoing line to the remote color.
    const base = commit.shared ? 'remote' : 'local'
    const ink = col ? base + '-side' : base
    const segments = incoming.map(({ ink }, i) => [i, 0, i, 12, ink])
    lanes = incoming.filter(l => l.oid !== commit.oid)
    for (const [i, oid] of commit.parents.entries()) {
      if (lanes.some(l => l.oid === oid)) continue
      lanes.splice(col + i, 0, { oid, ink: i ? base + '-side' : ink })
    }
    for (const [i, lane] of lanes.entries()) {
      const from = incoming.indexOf(lane)
      if (from !== -1) segments.push([from, 12, i, 24, lane.ink])
      if (commit.parents.includes(lane.oid)) {
        segments.push([col, 12, i, 24, lane.oid === commit.parents[0] ? ink : lane.ink])
      }
    }
    width = Math.max(width, col + 1, lanes.length)
    return { col, ink, segments }
  })
  const spacing = Math.min(12, 72 / Math.max(1, width - 1))
  return { rows, spacing, width: 18 + (width - 1) * spacing }
}

function svg(tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value)
  return el
}

function track({ col, ink, segments }, { width, spacing }, tip) {
  const x = n => 9 + spacing * n
  const el = svg('svg', { width, height: 24, 'aria-hidden': true })
  for (const [from, y1, to, y2, color] of segments) {
    const d = from === to ? `M ${x(from)} ${y1} V ${y2}` :
      `M ${x(from)} ${y1} C ${x(from)} 19 ${x(to)} 17 ${x(to)} ${y2}`
    el.append(svg('path', { d, class: 'graph-ink-' + color, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6 }))
  }
  const center = { cx: x(col), cy: 12, class: 'graph-ink-' + ink }
  if (tip) el.append(svg('circle', { ...center, r: 5, stroke: 'var(--blue)', 'stroke-width': 1.5, fill: 'var(--panel)' }))
  el.append(svg('circle', { ...center, r: tip ? 2.7 : 3.7, fill: 'currentColor' }))
  return el
}

function text(cls, value) {
  const span = document.createElement('span')
  span.className = 'graph-' + cls
  span.textContent = value
  return span
}

const icons = {
  local: 'M4 5v6M4 9C4 6 12 9 12 5M2 3a2 2 0 1 0 4 0a2 2 0 1 0-4 0M10 3a2 2 0 1 0 4 0a2 2 0 1 0-4 0M2 13a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  remote: 'M4 13a3 3 0 0 1-.5-5.96A4.5 4.5 0 0 1 12.45 7 3 3 0 0 1 12 13Z',
  tag: 'M2 2H8L15 9L9 15L2 8ZM5 5h1v1H5Z'
}
const labels = { local: '本地分支', remote: '远端分支', tag: '标签' }

function refBadge({ kind, name }) {
  const el = text('badge graph-' + kind, '')
  el.setAttribute('aria-label', labels[kind] + ' · ' + name)
  const symbol = svg('svg', { width: 13, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true })
  symbol.append(svg('path', { d: icons[kind], stroke: 'currentColor', 'stroke-width': 1.5, fill: 'none' }))
  el.append(symbol, text('ref', name))
  return el
}

function refBadges(refs) {
  const el = text('badges', '')
  const local = refs.find(r => r.head) ?? refs.find(r => r.kind === 'local')
  const remote = refs.find(r => r.upstream) ?? refs.find(r => r.kind === 'remote' && !r.name.endsWith('/HEAD'))
  const visible = [local, remote].filter(Boolean)
  if (!visible.length) visible.push(refs[0])
  for (const item of visible) el.append(refBadge(item))
  const extra = refs.filter(r => !visible.includes(r) && !(r.kind === 'remote' && r.name.endsWith('/HEAD')))
  if (extra.length) el.append(text('extra', '+' + extra.length))
  return el
}

export function renderGraph(container, { commits }, { onSelect, onMenu, onPreview, onLeave }) {
  if (!commits.length) {
    container.replaceChildren(text('empty', '暂无提交'))
    return
  }
  const focused = container.contains(document.activeElement) ? document.activeElement.dataset.oid : null
  const layout = lanesFor(commits)
  const fragment = document.createDocumentFragment()
  const rows = commits.map((commit, i) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'graph-row'
    button.dataset.oid = commit.oid
    button.tabIndex = -1
    const subject = commit.subject || '（无提交说明）'
    const date = new Date(commit.time * 1000).toLocaleString('zh-CN', { hour12: false })
    // A running standalone server can still return short names until restarted.
    const refs = commit.decorations ?? commit.refs.map(ref => ({
      kind: ref.startsWith('tag: ') ? 'tag' : 'local', head: ref.startsWith('HEAD -> '),
      name: ref.replace(/^(HEAD -> |tag: )/, '')
    }))
    const details = refs.map(ref => labels[ref.kind] + ' · ' + ref.name)
    const byline = commit.author + '  ·  ' + date
    button.setAttribute('aria-label', [subject, byline, commit.oid.slice(0, 8), ...details].join('\n'))
    button.setAttribute('aria-haspopup', 'menu')
    button.append(track(layout.rows[i], layout, i === 0), text('subject', subject), text('author', commit.author))
    if (refs.length) button.append(refBadges(refs))
    button.addEventListener('click', () => onSelect(commit))
    button.addEventListener('pointerenter', e => {
      if (e.pointerType !== 'touch') onPreview(button, commit, byline, details, e.clientX)
    })
    button.addEventListener('pointerleave', onLeave)
    function openMenu(e) {
      e.preventDefault()
      e.stopPropagation()
      onMenu(button, commit, e)
    }
    // Some desktop hosts handle the native menu before forwarding contextmenu.
    button.addEventListener('pointerdown', e => { if (e.button === 2) openMenu(e) })
    button.addEventListener('contextmenu', openMenu)
    button.addEventListener('keydown', e => {
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) return openMenu(e)
      const target = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: commits.length - 1 }[e.key]
      if (typeof target !== 'number') return
      e.preventDefault()
      rows[target]?.focus()
    })
    button.addEventListener('focus', () => {
      for (const row of rows) row.tabIndex = row === button ? 0 : -1
    })
    fragment.append(button)
    return button
  })
  const selected = rows.find(row => row.dataset.oid === focused) ?? rows[0]
  selected.tabIndex = 0
  container.replaceChildren(fragment)
  if (focused) selected.focus({ preventScroll: true })
}
