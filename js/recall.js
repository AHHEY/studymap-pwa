import { flattenNodes } from './storage.js';
import { escapeHtml as h } from './mindmap.js';
import { resetTimer } from './study.js';

export function createRecall(map, { closeDetail, assess }) {
  const bar = document.getElementById('recall-bar');
  const view = document.getElementById('view-map');
  const outline = document.getElementById('outline-container');
  let original = null,
    targets,
    missed,
    current,
    wasOutline;

  function exit() {
    if (!original) return;
    Object.assign(map, original);
    original = null;
    map.mask = null;
    map.reveal = null;
    bar.replaceChildren();
    bar.classList.add('hidden');
    view.classList.remove('recalling');
    map.viewport.classList.toggle('hidden', wasOutline);
    outline.classList.toggle('hidden', !wasOutline);
    map.render();
    map.applyTransform();
  }

  function start(node) {
    closeDetail();
    const keys = ['collapsed', 'scale', 'panX', 'panY', 'selectedId', 'searchTerm', 'importantOnly', 'root'];
    original = Object.fromEntries(keys.map((k) => [k, map[k]]));
    wasOutline = !outline.classList.contains('hidden');
    map.viewport.classList.remove('hidden');
    outline.classList.add('hidden');
    view.classList.add('recalling');
    Object.assign(map, {
      root: node,
      collapsed: new Set(),
      importantOnly: false,
      searchTerm: '',
      selectedId: null,
    });
    targets = new Set(
      flattenNodes(node)
        .slice(node.children?.length ? 1 : 0)
        .map((x) => x.node.id),
    );
    missed = new Set();
    map.mask = new Set(targets);
    current = null;
    bar.classList.remove('hidden');
    map.reveal = (id) => {
      if (!targets.has(id)) return;
      map.mask.delete(id);
      current = map.nodeMap.get(id).node;
      render();
      map.focusNode(id);
    };
    render();
    map.render();
    map.fit();
    if (map.scale < 0.8) map.focusNode([...targets][0]);
    resetTimer();
  }

  function render() {
    const hidden = map.mask.size;
    const first = map.nodeMap.get([...map.mask][0])?.node;
    const parent = first && map.nodeMap.get(map.parentMap.get(first.id))?.node;
    bar.innerHTML = `<div class="line">
      <b>背诵 · 已揭晓 ${targets.size - hidden}/${targets.size}</b>
      <button class="btn btn-sm" id="reveal-all">全部揭晓</button>
      <button class="btn btn-sm" id="end-recall">退出</button></div>
      ${
        current
          ? `<div class="recall-note"><b>${h(current.title)}</b> ${h([current.subtitle, current.syntax, ...(current.points || [])].filter(Boolean).join(' · '))}</div>
      <div class="choices"><button class="btn" data-recall="again">忘了</button>
      <button class="btn" data-recall="fuzzy">模糊</button>
      <button class="btn btn-primary" data-recall="mastered">记住了</button></div>`
          : `<span class="muted small">${hidden ? '点按节点揭晓 · ' + h(parent?.title || '回忆本章') : '已全部揭晓，点击节点可自评'}</span>`
      }
      ${missed.size ? `<button class="btn btn-sm" id="repeat-missed">只练忘记的 ${missed.size} 项</button>` : ''}`;
    document.getElementById('end-recall').onclick = exit;
    document.getElementById('reveal-all').onclick = () => {
      map.mask.clear();
      current = null;
      render();
      map.render();
    };
    if (missed.size)
      document.getElementById('repeat-missed').onclick = () => {
        targets = new Set(missed);
        map.mask = new Set(targets);
        current = null;
        render();
        map.focusNode([...targets][0]);
        resetTimer();
      };
    bar.querySelectorAll('[data-recall]').forEach(
      (btn) =>
        (btn.onclick = () => {
          const rate = btn.dataset.recall;
          assess(current, rate);
          if (rate === 'mastered') missed.delete(current.id);
          else missed.add(current.id);
          current = null;
          render();
          resetTimer();
          if (map.mask.size) map.focusNode([...map.mask][0]);
          else map.render();
        }),
    );
  }
  return { start, exit };
}
