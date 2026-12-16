import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderDiff} from '../public/diff.js';

// Only the DOM operations used by the renderer. No browser packages required.
class Node {
  ownerDocument = {createElement: () => new Node()};
  classList = {add: name => { this.className += ' ' + name; }};
  dataset = {};
  children = [];
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  set textContent(s) { this.children = [s]; }
  get textContent() { return this.children.map(n => n.textContent ?? n).join(''); }
}

const patch = [
  'diff --git a/code b/code', '--- a/code', '+++ b/code',
  '@@ -1,4 +1,3 @@ fn()', ' context', '-卡牌 🐱', '--- old', '+卡牌 🐶', ' end',
  '@@ -3050 +3049,2 @@', '-old', '\\ No newline at end of file',
  '+++ new', '+\t<img onerror="bad">', '\\ No newline at end of file', ''
].join('\r\n');

test('unified diff keeps order, Unicode edits, line numbers, whitespace and literal markup', () => {
  const root = new Node();
  assert.deepEqual(renderDiff(root, {patch}), {added: 3, removed: 3});
  const rows = root.children[0].children;
  assert.deepEqual(rows.map(row => row.textContent), [
    '@@ -1,4 +1,3 @@ fn()', 'context', '卡牌 🐱', '-- old', '卡牌 🐶', 'end',
    '@@ -3050 +3049,2 @@', 'old文件末尾无换行', '++ new', '\t<img onerror="bad">文件末尾无换行'
  ]);
  assert.equal(rows[2].children[0].children[1].textContent, '🐱');
  assert.deepEqual(rows[5].dataset, {number: 4, next: 3});
  assert.deepEqual(rows[9].dataset, {number: '', next: 3050});
});

test('split diff pairs changes, adds gaps and respects zero-length ranges', () => {
  const root = new Node();
  const more = '@@ -4000,0 +4000 @@\n+new\n@@ -4100 +4101,0 @@\n-gone\n';
  assert.deepEqual(renderDiff(root, {patch: patch + more}, true), {added: 4, removed: 4});
  const rows = root.children[0].children;
  assert.deepEqual(rows[2].children.map(n => n.textContent), ['卡牌 🐱', '卡牌 🐶']);
  assert.equal(rows[3].children[1].className, 'diff-gap');
  assert.equal(rows.at(-3).children[0].className, 'diff-gap');
  assert.equal(rows.at(-1).children[1].className, 'diff-gap');
  assert.equal(rows.at(-1).children[0].dataset.number, 4100);
});

test('empty, binary, mode and truncated diffs stay explicit and replace previous result', () => {
  const root = new Node();
  renderDiff(root, {binary: true, patch});
  assert.match(root.textContent, /二进制/);
  renderDiff(root, {patch: 'old mode 100644\nnew mode 100755'});
  assert.match(root.textContent, /100644 → 100755/);
  renderDiff(root, {patch: 'new file mode 100644'});
  assert.match(root.textContent, /空文件/);
  renderDiff(root, {patch: '@@ -0,0 +1,10 @@\n+part', truncated: true});
  assert.match(root.textContent, /部分差异/);
  assert.match(root.textContent, /part/);
  assert.doesNotMatch(root.textContent, /空文件/);
});
