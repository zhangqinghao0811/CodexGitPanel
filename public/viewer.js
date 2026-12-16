import {connectHost} from './host.js';
import {renderDiff} from './diff.js';

async function startDiffViewer() {
  const make = (tag, cls, text = '') => {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  };
  const bar = make('header', 'row toolbar');
  const name = make('b', 'fill clip', '正在读取差异…');
  const toggle = make('button', '', '并排对比');
  const refresh = make('button', '', '刷新');
  bar.append(name, toggle, refresh);
  const summary = make('div', 'row subbar');
  const source = make('span', 'fill clip');
  const plus = make('span', ''), minus = make('span', '');
  plus.id = 'adds'; minus.id = 'dels';
  summary.append(source, plus, minus);
  const content = make('div', 'scroll');
  const viewer = make('section', '');
  viewer.id = 'preview';
  viewer.append(bar, summary, content);
  document.body.replaceChildren(viewer);
  toggle.disabled = refresh.disabled = true;
  let data, split = false;
  const showError = error => {
    plus.textContent = minus.textContent = '';
    toggle.disabled = true;
    const message = make('div', 'diff-empty', error.message || '无法读取差异。');
    message.setAttribute('role', 'alert');
    content.replaceChildren(message);
  };
  function paint() {
    const counts = renderDiff(content, data, split);
    plus.textContent = '+' + counts.added;
    minus.textContent = '−' + counts.removed;
    toggle.textContent = split ? '统一对比' : '并排对比';
    toggle.disabled = !!data.binary || (!counts.added && !counts.removed);
  }
  toggle.onclick = () => {split = !split; paint();};
  try {
    const bridge = await connectHost();
    if (bridge.theme === 'light' || bridge.theme === 'dark') document.documentElement.dataset.theme = bridge.theme;
    const file = await bridge.fileInput();
    async function reload() {
      refresh.disabled = true;
      refresh.textContent = '刷新中…';
      try {
        data = await bridge.call('git_view_diff', {name:file.name});
        const scope = {staged:'已暂存', working:'工作区', conflict:'合并冲突', history:'提交'}[data.scope] || '更改';
        const where = data.oid ? data.oid.slice(0, 8) : scope;
        const filename = data.path.split(/[\\/]/).at(-1);
        document.title = filename + ' · ' + where;
        name.textContent = filename;
        name.title = data.path;
        source.title = source.textContent = where + '  ·  ' + (data.oldPath ? data.oldPath + ' → ' : '') + data.path;
        paint();
      } catch (error) {
        if (!data) name.textContent = '文件差异';
        showError(error);
      } finally {
        refresh.disabled = false;
        refresh.textContent = '刷新';
      }
    }
    refresh.onclick = reload;
    await reload();
  } catch (error) {
    name.textContent = '文件差异';
    showError(error);
  }
}
startDiffViewer();
