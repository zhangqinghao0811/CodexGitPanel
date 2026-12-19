import test from 'node:test'
import assert from 'node:assert/strict'
import { renderGraph } from '../public/graph.js'

class Node {
  children = []
  dataset = {}
  events = {}
  append(...nodes) { this.children.push(...nodes) }
  replaceChildren(fragment) { this.children = fragment.children }
  contains() { return false }
  setAttribute(name, value) { this[name] = value }
  addEventListener(name, listener) { this.events[name] = listener }
}

test('graph colors the shared node and outgoing line and keeps local and remote badges visible together', t => {
  const original = globalThis.document
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document })
  const node = () => new Node()
  globalThis.document = { createElement: node, createElementNS: node, createDocumentFragment: node }
  const local = { kind: 'local', name: 'main', head: true }
  const remote = { kind: 'remote', name: 'Gitea/main', upstream: true }
  const alias = { kind: 'remote', name: 'Gitea/HEAD' }
  const commits = [
    { oid: 'a', parents: ['b'], decorations: [local], shared: false },
    { oid: 'b', parents: ['c'], decorations: [alias, remote], shared: true },
    { oid: 'c', parents: [], decorations: [], shared: true }
  ]
  const graph = node()
  let selected
  const draw = () => renderGraph(graph, { commits }, { onSelect: commit => { selected = commit } })
  draw()
  const [tip, boundary] = graph.children
  assert.equal(tip.children[0].children.at(-1).class, 'graph-ink-local')
  assert.deepEqual(boundary.children[0].children.map(n => n.class), [
    'graph-ink-local', 'graph-ink-remote', 'graph-ink-remote'
  ])
  assert.equal(boundary.children.at(-1).children[0]['aria-label'], '远端分支 · Gitea/main')
  boundary.events.click()
  assert.equal(selected, commits[1])
  commits[0].decorations = [alias, remote, local]
  commits[0].shared = true
  draw()
  const badges = graph.children[0].children.at(-1).children
  assert.deepEqual(badges.map(n => n.className), ['graph-badge graph-local', 'graph-badge graph-remote'])
  assert.deepEqual(badges.map(n => n.children[1].textContent), ['main', 'Gitea/main'])
  assert.notEqual(badges[0].children[0].children[0].d, badges[1].children[0].children[0].d)
})
