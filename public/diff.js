// Keep file metadata outside hunks. A source line can itself begin with --- or +++.
function parsePatch(patch) {
  let before, after, left = 0, right = 0, previous, block;
  let added = 0, removed = 0, maxLine = 0;
  const rows = [];
  const lines = patch.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  for (const raw of lines) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[3]);
      left = Number(hunk[2] ?? 1);
      right = Number(hunk[4] ?? 1);
      maxLine = Math.max(maxLine, before + left - 1, after + right - 1);
      rows.push({header: raw});
      previous = block = null;
      continue;
    }
    if (raw.startsWith('\\ ') && previous) {
      previous.noNewline = true;
      continue;
    }
    if (!left && !right) continue;
    const text = raw.slice(1);
    if (raw[0] === ' ' || !raw) {
      if (!left || !right) continue;
      block = null;
      previous = {text, before: before++, after: after++};
      rows.push(previous);
      left--;
      right--;
    } else if (raw[0] === '-' && left) {
      if (!block || block.add.length) rows.push(block = {del: [], add: []});
      previous = {text, before: before++};
      block.del.push(previous);
      left--;
      removed++;
    } else if (raw[0] === '+' && right) {
      if (!block) rows.push(block = {del: [], add: []});
      previous = {text, after: after++};
      block.add.push(previous);
      right--;
      added++;
    }
  }
  return {rows, maxLine, added, removed};
}

// Use Unicode code points so a change between two emoji does not split a surrogate pair.
function highlightPair(del, add) {
  const a = Array.from(del.text), b = Array.from(add.text);
  const n = Math.min(a.length, b.length);
  let start = 0, tail = 0;
  while (start < n && a[start] === b[start]) start++;
  while (start + tail < n && a[a.length - tail - 1] === b[b.length - tail - 1]) tail++;
  if (!start && !tail) return;
  for (const [line, chars] of [[del, a], [add, b]]) {
    const end = chars.length - tail;
    if (end > start) line.parts = [chars.slice(0, start).join(''), chars.slice(start, end).join(''), chars.slice(end).join('')];
  }
}

function emptyMessage(data) {
  const patch = data.patch || '';
  if (data.message) return data.message;
  if (data.binary || /^Binary files |^GIT binary patch/m.test(patch)) return '二进制文件无法显示文本差异';
  if (/^diff --(?:cc|combined) /m.test(patch)) return '此文件存在合并冲突，请在编辑器中查看';
  const mode = /^old mode (\d+)\r?\nnew mode (\d+)/m.exec(patch);
  if (mode) return `文件权限变更  ${mode[1]} → ${mode[2]}`;
  if (data.oldPath || /^rename from /m.test(patch)) return '文件已重命名，内容未变';
  if (/^new file mode /m.test(patch)) return '新增了空文件';
  if (/^deleted file mode /m.test(patch)) return '删除了空文件';
  return '没有可显示的文本差异';
}

export function renderDiff(container, data, split = false) {
  const {rows, maxLine, added, removed} = parsePatch(data.binary ? '' : data.patch || '');
  function element(tag, cls, text) {
    const el = container.ownerDocument.createElement(tag);
    el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function line(row, side) {
    if (!row) return element('div', 'diff-gap');
    const kind = row.before == null ? 'add' : row.after == null ? 'del' : 'context';
    const el = element('div', 'diff-line diff-' + kind);
    el.dataset.number = (side ? row[side] : row.before) ?? '';
    if (!side) el.dataset.next = row.after ?? '';
    const code = element('span', 'diff-code');
    if (row.parts) {
      const [prefix, edit, suffix] = row.parts;
      code.append(prefix, element('mark', 'diff-edit', edit), suffix);
    } else {
      code.textContent = row.text;
    }
    if (row.noNewline) code.append(element('span', 'diff-eof', '文件末尾无换行'));
    el.append(code);
    return el;
  }
  const view = element('div', split ? 'diff-view diff-split' : 'diff-view');
  if (maxLine >= 1000) view.classList.add(maxLine >= 100000 ? 'diff-million' : 'diff-large');
  function pair(a, b) {
    const el = element('div', 'diff-pair');
    el.append(line(a, 'before'), line(b, 'after'));
    view.append(el);
  }
  if (data.truncated && !data.binary) view.append(element('div', 'diff-notice', data.message || '文件较大，仅显示部分差异'));
  if (!rows.length && (!data.truncated || data.binary)) view.append(element('div', 'diff-empty', emptyMessage(data)));
  for (const row of rows) {
    if (row.header) {
      view.append(element('div', 'diff-hunk', row.header));
    } else if (row.del) {
      const {del, add} = row;
      for (let i = 0; i < Math.min(del.length, add.length); i++) highlightPair(del[i], add[i]);
      if (split) {
        for (let i = 0; i < Math.max(del.length, add.length); i++) pair(del[i], add[i]);
      } else {
        for (const change of del) view.append(line(change));
        for (const change of add) view.append(line(change));
      }
    } else if (split) pair(row, row);
    else view.append(line(row));
  }
  container.replaceChildren(view);
  container.scrollTop = container.scrollLeft = 0;
  return {added, removed};
}
