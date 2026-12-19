import { escapeHtml as h } from './format.mjs';
import { icon } from './icons.mjs';
import { gradePill } from './racing-ui.mjs';
import { choiceField } from './segmented-control.mjs';
import { withChampions } from './sibling-champions.mjs';

// The positions only steer the labels. The coordinates always come from the dosage records.
const stars = new Map([
  [1, ['领衔', 'bottom']], [6, ['贤德之君', 'right']],
  [4, ['自由岛', 'left']], [3, ['蒙面舞会', 'left']],
  [2, ['星映天下', 'right']], [5, ['坚韧力', 'top']],
]);

export function dosageMarkers(rows) {
  return {
    symbol: 'circle', symbolSize: 11, animation: false,
    label: { show: true, fontSize: 11, fontWeight: 600, padding: [4,5], borderRadius: 6, distance: 4 },
    data: rows.filter(row => stars.has(row.horse_id)).map(raw => {
      const [name, position] = stars.get(raw.horse_id);
      return { name, raw, coord: [raw.dosage_index, raw.center_of_distribution],
        label: { position, formatter: name } };
    }),
  };
}

export function dosageGuide(records) {
  const indexed = new Map(records.map(r => [r.horse_id,r]));
  const items = [...stars].filter(([id]) => indexed.has(id)).map(([id,[name]]) => {
    const r = indexed.get(id);
    return `<button type="button" data-open-horse="${id}" title="${h(r.name)}">
      <strong>${name} ${icon('arrow-right')}</strong>
      <span>DI ${r.dosage_index.toFixed(2)} · CD ${r.center_of_distribution.toFixed(2)}</span>
      <small>DP ${h(r.dosage_profile_text)}</small>
    </button>`;
  });
  return `<section class="dosage-guide" aria-label="代表马速览">${items.join('')}</section>`;
}

export function damsireHighlights(rows) {
  const leading = metric => rows.filter(row => metric !== 'winner_foal_rate' || row.foals >= 5).sort((a,b) => b[metric] - a[metric] || b.foals - a.foals)[0];
  const stats = [['胜马最多','winners'],['重赏马最多','graded_winners'],['最高胜马率 · 5 匹起','winner_foal_rate']];
  return `<div class="damsire-leaders">${stats.map(([title,metric]) => {
    const row = leading(metric);
    if (!row) return '';
    return `<button type="button" data-progeny-filter-key="broodmare_sire" data-progeny-filter-value="${h(row.label)}">
      <small>${title} ${icon('arrow-right')}</small><strong>${h(row.label)}</strong>
      <span>${row.foals} 匹中 ${row.winners} 匹获胜 · ${metric === 'winner_foal_rate' ? (100 * row.winner_foal_rate).toFixed(1) + '%' : row.graded_winners + ' 匹重赏马'}</span>
    </button>`;
  }).join('')}</div>`;
}

export async function mountSiblingGallery(host, horses, { fetchStaticData, openHorse, navigateToProgeny }) {
  if (!host || host.dataset.loaded) return;
  host.dataset.loaded = 'true';
  let rows;
  try {
    rows = withChampions(horses, await fetchStaticData('black_type_siblings.json')).filter(h => h.sibling_graded);
  } catch {
    delete host.dataset.loaded;
    host.innerHTML = '<button type="button">重新读取同母冠军</button>';
    host.querySelector('button').onclick = () => mountSiblingGallery(host, horses, { fetchStaticData, openHorse, navigateToProgeny });
    return;
  }
  const classic = rows.filter(h => h.sibling_g1);
  host.innerHTML = `<header><h3>名门同母产驹</h3>${choiceField('siblingScope','同母冠军等级',[
    ['g1', 'G1 冠军 · ' + classic.length], ['graded','重赏冠军 · ' + rows.length],
  ])}</header><div class="sibling-lineup"></div><button type="button" class="sibling-all"></button>`;
  const control = host.querySelector('#siblingScope'), all = host.querySelector('.sibling-all');
  const grid = host.querySelector('.sibling-lineup');
  const show = () => {
    const selected = control.value === 'g1' ? classic : rows;
    grid.innerHTML = selected.slice(0,6).map(horse => {
      const win = horse.champions[0];
      return `<article>
        <small>母马 · ${h(horse.dam)}</small>
        <button type="button" data-sibling-profile="${horse.id}" class="horse-link" data-link-purpose="drill">${h(horse.name)} ${icon('arrow-right')}</button>
        <a href="${h(win.source_url)}" data-link-purpose="source" target="_blank" rel="noopener noreferrer" title="${h(win.race)} · ${h(win.date)}">${gradePill(win.grade)} ${h(win.name)} ${icon('external')}</a>
      </article>`;
    }).join('');
    all.innerHTML = `查看全部 ${selected.length} 匹产驹 ${icon('arrow-right')}`;
  };
  grid.onclick = e => {
    const button = e.target.closest('[data-sibling-profile]');
    if (button) openHorse(button.dataset.siblingProfile);
  };
  all.onclick = () => navigateToProgeny({ sibling: control.value });
  control.onchange = show;
  show();
}
