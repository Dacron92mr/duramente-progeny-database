import { escapeHtml as html, formatNumber, formatRate, money } from './format.mjs';
import { icon } from './icons.mjs';
import { choiceField } from './segmented-control.mjs';

const formLabel = pattern => pattern.replaceAll('x', '×');
const metrics = [
  ['foals', '产驹数'], ['share', '构成比'], ['winner_foal_rate', '胜马率'],
  ['graded_foal_rate', '重赏率'], ['median_earnings_per_runner', '中位奖金'],
];

function groupByAncestor(charts) {
  const groups = new Map();
  const totals = new Map(charts.cross_bubble.map(row => [row.label, row.foals]));
  for (const row of charts.ancestor_form_comparison) {
    const name = row.ancestor;
    if (!groups.has(name)) groups.set(name, { name, rows: [] });
    groups.get(name).rows.push(row);
  }
  for (const group of groups.values()) {
    group.rows.sort((a, b) => b.foals - a.foals);
    group.foals = totals.get(group.name) || group.rows.reduce((sum, row) => sum + row.foals, 0);
    group.forms = group.rows.length;
    group.concentration = group.rows[0].foals / group.foals;
  }
  return [...groups.values()];
}

function summary(group, index) {
  const { name, foals, forms, rows } = group;
  const segments = rows.slice(0, 3).map(row => ({
    label: formLabel(row.pattern), share: row.foals / foals,
  }));
  const rest = foals - rows.slice(0, 3).reduce((sum, row) => sum + row.foals, 0);
  if (rest > 0) segments.push({ label: '其他', share: rest / foals });
  return `<article class="ancestor-group" data-ancestor-key="${index}">
    <button class="ancestor-summary" type="button" data-toggle-ancestor="${index}"
      aria-expanded="false" aria-controls="cross-detail-${index}">
      <span class="ancestor-info">
        <strong>${html(name)}</strong><small>${foals} 匹 · ${forms} 种形式</small>
      </span>
      <span class="ancestor-composition">
        <span class="ancestor-stack" aria-hidden="true">${segments.map(segment =>
          `<i style="width:${segment.share * 100}%"></i>`).join('')}</span>
        <span class="ancestor-segment-summary">${segments.map(segment =>
          `<span>${html(segment.label)} <b>${formatRate(segment.share)}</b></span>`).join('')}</span>
      </span>
      ${icon('chevron-down')}
    </button>
    <div id="cross-detail-${index}" class="ancestor-detail" hidden></div>
  </article>`;
}

function detailTable(group, representatives) {
  const headings = metrics.map(([key, label]) =>
    `<th scope="col"><button type="button" data-ancestor-detail-sort="${key}">${label}${icon('arrow-down')}</button></th>`
  ).join('');
  const rows = group.rows.map((row, index) => {
    const pattern = formLabel(row.pattern);
    const values = [
      formatNumber(row.foals),
      formatRate(row.foals / group.foals),
      `${formatRate(row.winner_foal_rate)} <small>${row.winners}/${row.foals}</small>`,
      `${formatRate(row.graded_foal_rate)} <small>${row.graded_winners}/${row.foals}</small>`,
      money(row.median_earnings_per_runner),
    ];
    return `<tr data-form-index="${index}">
      <th scope="row">
        <button type="button" class="cross-drill" data-cross-search="${html(group.name)} ${html(pattern)}"
          aria-label="查看 ${html(group.name)} ${html(pattern)} 的 ${row.foals} 匹产驹">${html(pattern)} ${icon('arrow-right')}</button>
      </th>
      ${values.map((value, i) => `<td data-label="${metrics[i][1]}">${value}</td>`).join('')}
      <td class="cross-horses" data-label="代表马">${representatives(row.representatives)}</td>
    </tr>`;
  }).join('');
  return `<table class="ancestor-detail-table" aria-label="${html(group.name)} 的近交形式">
    <thead><tr><th scope="col">Cross 形式</th>${headings}<th scope="col">代表马</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

// Reorder existing rows so expanded representatives and keyboard focus survive sorting.
function sortDetails(button, group) {
  const table = button.closest('table');
  const column = button.closest('th');
  const descending = column.getAttribute('aria-sort') !== 'descending';
  table.querySelector('[aria-sort]')?.removeAttribute('aria-sort');
  column.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
  const metric = button.dataset.ancestorDetailSort;
  const value = row => group.rows[row.dataset.formIndex][metric === 'share' ? 'foals' : metric];
  const body = table.tBodies[0];
  const ordered = [...body.rows].sort((left, right) => {
    const a = value(left), b = value(right);
    if (a == null || b == null) return Number(a == null) - Number(b == null);
    return descending ? b - a : a - b;
  });
  body.append(...ordered);
}

export function mountCrossExplorer(root, charts, { representatives, wireLinks, search }) {
  const groups = groupByAncestor(charts);
  root.innerHTML = `
    <summary><strong>Cross 探索器</strong><span>${groups.length} 位祖先 ${icon('chevron-down')}</span></summary>
    <div class="pedigree-explorer-controls">
      <label>${icon('search')}<input id="ancestorGroupSearch" type="search" aria-label="搜索祖先" placeholder="搜索祖先" list="ancestorOptions"></label>
      <datalist id="ancestorOptions">${groups.map(group => group.name).sort((a, b) => a.localeCompare(b, 'ja'))
        .map(name => `<option value="${html(name)}"></option>`).join('')}</datalist>
      ${choiceField('ancestorSortButtons', '祖先排列', [
        ['foals', '产驹最多'], ['concentration', '主要形式占比'], ['forms', '组合最多'],
      ])}
    </div>
    <div id="ancestorGroupedTable" class="ancestor-group-table">${groups.map(summary).join('')}</div>
    <p class="ancestor-empty" role="status" hidden>没有匹配的祖先，请换个名字试试。</p>`;
  const list = root.querySelector('#ancestorGroupedTable');
  const input = root.querySelector('#ancestorGroupSearch');
  const sort = root.querySelector('#ancestorSortButtons');
  const articles = [...list.children];
  const groupOf = element => groups[element.closest('.ancestor-group').dataset.ancestorKey];
  input.addEventListener('input', () => {
    const q = input.value.normalize('NFKC').trim().toLowerCase();
    for (const article of articles) {
      article.hidden = !groupOf(article).name.normalize('NFKC').toLowerCase().includes(q);
    }
    root.querySelector('.ancestor-empty').hidden = articles.some(article => !article.hidden);
  });
  function orderGroups() {
    const key = sort.value;
    articles.sort((left, right) => {
      const a = groupOf(left), b = groupOf(right);
      return b[key] - a[key] || b.foals - a.foals || a.name.localeCompare(b.name, 'ja');
    });
    list.append(...articles);
  }
  orderGroups();
  sort.addEventListener('change', orderGroups);
  list.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-cross-search')) return search(button.dataset.crossSearch);
    if (button.hasAttribute('data-ancestor-detail-sort')) return sortDetails(button, groupOf(button));
    if (!button.hasAttribute('data-toggle-ancestor')) return;
    const detail = button.nextElementSibling;
    if (!detail.childElementCount) {
      detail.innerHTML = detailTable(groupOf(button), representatives);
      wireLinks(detail);
      detail.querySelector('[data-ancestor-detail-sort="foals"]').closest('th').setAttribute('aria-sort', 'descending');
    }
    detail.hidden = !detail.hidden;
    button.setAttribute('aria-expanded', String(!detail.hidden));
  });
}
