import { escapeHtml } from './format.mjs';

const views = [
  ['产驹列表', 'progeny'], ['种牡马生涯', 'sire'], ['血统分析', 'pedigree'],
  ['生产与繁殖', 'production'], ['赛马场', 'racecourse'],
];
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().trim();

export function commandResults(query, horses) {
  const term = normalize(query);
  const pages = views.map(([label, view]) => ({ label, kind: '页面', view }));
  pages.push({ label: '更新履历', kind: '页面', url: './updates.html' });
  const years = [...new Set(horses.map(h => h.birth_year).filter(Boolean))].sort();
  const filters = [
    { label: '现役', kind: '筛选', filters: { quick: 'active' } },
    { label: '重赏冠军', kind: '筛选', filters: { quick: 'graded' } },
    { label: 'G1 冠军', kind: '筛选', filters: { quick: 'g1' } },
    ...years.map(year => ({ label: year + ' 年出生', kind: '筛选', filters: { year } })),
  ];
  const matches = [...pages, ...filters].filter(item => normalize(item.label).includes(term));
  if (!term) return matches;
  for (const horse of horses) {
    if ([horse.name, horse.name_en, horse.hkjc_name_zh, horse.search_aliases].some(value => normalize(value).includes(term))) {
      matches.push({ label: horse.name, detail: [horse.hkjc_name_zh, horse.name_en].filter(Boolean).join(' · '), kind: '产驹', horse: horse.id });
    }
    if (matches.length >= 24) break;
  }
  return matches;
}

export function mountCommandPalette({ getHorses, select }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'command-palette';
  dialog.setAttribute('aria-label', '搜索资料库');
  dialog.innerHTML = '<label><span class="sr-only">搜索马名、页面或筛选</span><input type="search" placeholder="搜索马名、页面或筛选" role="combobox" aria-expanded="true" aria-controls="commandResults" aria-autocomplete="list" autocomplete="off"></label><div id="commandResults" role="listbox" aria-label="搜索结果"></div>';
  document.body.append(dialog);
  const input = dialog.querySelector('input');
  const list = dialog.querySelector('[role=listbox]');
  let horses = [], results = [], active = 0;
  let trigger;
  function close() {
    dialog.close();
    if (trigger?.isConnected && trigger !== document.body) trigger.focus({ preventScroll: true });
    else document.querySelector('#commandOpen')?.focus({ preventScroll: true });
  }
  function highlight(index) {
    active = index;
    if (!results.length) { input.removeAttribute('aria-activedescendant'); return; }
    for (const [i, node] of [...list.children].entries()) node.setAttribute('aria-selected', String(i === index));
    input.setAttribute('aria-activedescendant', list.children[index].id);
    list.children[index].scrollIntoView({ block: 'nearest' });
  }
  function render() {
    results = commandResults(input.value, horses);
    list.innerHTML = results.map((r, i) =>
      `<div id="command-${i}" data-index="${i}" role="option"><div><strong>${escapeHtml(r.label)}</strong>${r.detail ? `<small>${escapeHtml(r.detail)}</small>` : ''}</div><span>${r.kind}</span></div>`
    ).join('') || '<p role="status">没有找到匹配项</p>';
    highlight(0);
  }
  function choose(index) {
    if (!results[index]) return;
    close();
    select(results[index]);
  }
  dialog.addEventListener('click', e => {
    const option = e.target.closest('[data-index]');
    if (option) choose(Number(option.dataset.index));
    else if (e.target === dialog) close();
  });
  input.addEventListener('input', render);
  dialog.addEventListener('keydown', e => {
    if (!dialog.open) return;
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); choose(active); }
    if (results.length && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      highlight((active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    }
  });
  return async function open() {
    if (dialog.open) return;
    trigger = document.activeElement;
    input.value = '';
    dialog.showModal();
    input.focus();
    render();
    try { horses = await getHorses(); } catch { return; }
    if (dialog.open) render();
  };
}
