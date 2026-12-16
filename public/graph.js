// Traverse children before their parents. A lane tracks the next commit we expect to
// encounter on a branch. Joins remove a lane and merges introduce additional lanes.
function lanesFor(commits) {
  let lanes = [], color = 0, width = 1
  const rows = commits.map(commit => {
    const incoming = lanes
    const index = incoming.findIndex(l => l.oid === commit.oid)
    const col = index < 0 ? incoming.length : index
    const ink = index < 0 ? color++ % 6 : incoming[col].ink
    const segments = incoming.map(({ ink }, i) => [i, 0, i, 12, ink])
    lanes = incoming.filter(l => l.oid !== commit.oid)
    for (const [i, oid] of commit.parents.entries()) {
      if (lanes.some(l => l.oid === oid)) continue
      lanes.splice(col + i, 0, { oid, ink: i ? color++ % 6 : ink })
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
  if (tip) el.append(svg('circle', { ...center, r: 5, stroke: 'currentColor', 'stroke-width': 1.5, fill: 'var(--panel)' }))
  el.append(svg('circle', { ...center, r: tip ? 2.7 : 3.7, fill: 'currentColor' }))
  return el
}

function text(cls, value) {
  const span = document.createElement('span')
  span.className = 'graph-' + cls
  span.textContent = value
  return span
}

function refBadge(refs) {
  const ref = refs.find(r => r.startsWith('HEAD -> ')) ?? refs[0]
  const tag = ref.startsWith('tag: ')
  const label = ref.replace(/^(HEAD -> |tag: )/, '')
  const el = text('badge', '')
  const symbol = svg('svg', { width: 13, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true })
  const d = tag ? 'M2 2H8L15 9L9 15L2 8ZM5 5h1v1H5Z' :
    'M4 5v6M4 9C4 6 12 9 12 5M2 3a2 2 0 1 0 4 0a2 2 0 1 0-4 0M10 3a2 2 0 1 0 4 0a2 2 0 1 0-4 0M2 13a2 2 0 1 0 4 0a2 2 0 1 0-4 0'
  symbol.append(svg('path', { d, stroke: 'currentColor', 'stroke-width': 1.5, fill: 'none' }))
  el.append(symbol, text('ref', label))
  if (refs.length > 1) el.append('+' + (refs.length - 1))
  return el
}

export function renderGraph(container, { commits }, { onSelect }) {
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
    button.title = [subject, commit.author + '  ·  ' + date, commit.oid.slice(0, 8), ...commit.refs].join('\n')
    button.setAttribute('aria-label', button.title)
    button.append(track(layout.rows[i], layout, i === 0), text('subject', subject), text('author', commit.author))
    if (commit.refs.length) button.append(refBadge(commit.refs))
    button.addEventListener('click', () => onSelect(commit))
    button.addEventListener('keydown', e => {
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
