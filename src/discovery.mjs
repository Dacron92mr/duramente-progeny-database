import { mountChartSources } from './chart-context.mjs';
import { readPreference, savePreference } from './preferences.mjs';
import { icon } from './icons.mjs';
import { matchesQuickFilter } from './filtering.mjs';

export function discoveryStats(horses) {
  const years = [...new Set(horses.map(h => Number(h.birth_year)).filter(year => Number.isInteger(year) && year > 0))].sort();
  return { total: horses.length, years, graded: horses.filter(h => matchesQuickFilter(h, 'graded')).length };
}

export function mountDiscovery(host, horses) {
  if (!host || host.childElementCount) return;
  const { years, graded } = discoveryStats(horses);
  const counts = new Map();
  for (const horse of horses) {
    const year = Number(horse.birth_year);
    counts.set(year, (counts.get(year) || 0) + 1);
  }
  const cohorts = years.map(year => `<a href="?year=${year}" style="--year-colour:${window.DuramenteColors.crops[year] || 'var(--muted)'}" aria-label="${year} 年出生 · ${counts.get(year)} 匹"><span>${year}</span><strong>${counts.get(year)}<small> 匹</small></strong></a>`).join('');
  const defaultGuide = matchMedia('(min-width: 1001px)').matches ? 'open' : 'closed';
  const open = readPreference('duramente-guide', defaultGuide) === 'open';
  host.innerHTML = `<details class="discovery-overview" ${open ? 'open' : ''}>
    <summary><span>${icon('book')} 典藏导览</span><span class="overview-toggle"><span class="when-open">收起</span><span class="when-closed">展开</span>${icon('chevron-down')}</span></summary>
    <div class="discovery-body">
      <div class="discovery-intro"><h2>一匹父马，五个世代</h2><p>${years[0]} 至 ${years.at(-1)} 年出生的子嗣中，有 <a href="?quick=graded">${graded} 匹重赏冠军</a>。</p>
      <nav class="discovery-paths" aria-label="探索资料库"><a href="?quick=g1">认识 G1 冠军 ${icon('chevron-right')}</a><a href="?view=sire&sire=crop">比较出生世代 ${icon('chevron-right')}</a><a href="?view=pedigree">读懂母系血统 ${icon('chevron-right')}</a></nav></div>
      <nav class="guide-crops" aria-label="按出生世代浏览">${cohorts}</nav>
    </div>
  </details>`;
  const guide = host.querySelector('details');
  guide.querySelector('summary').addEventListener('click', event => {
    event.preventDefault();
    guide.open = !guide.open;
    savePreference('duramente-guide', guide.open ? 'open' : 'closed');
  });
}

// Appendices collect source notes, citations and the original long tables.
// Exhibits stay in their authored order and keep their chart-specific controls.
export function organizeAnalysis(root, render) {
  if (root.dataset.organized) return;
  root.dataset.organized = 'true';
  const panels = root.querySelectorAll('[data-sire-panel], [data-pedigree-panel], [data-production-panel]');
  const ids = [...root.querySelectorAll('[id]')].map(el => el.id);
  if (root.id === 'sireContent') ids.push('sireSameAgeChart', 'sireCropWinnersChart', 'sireAwdDumbbellChart');
  mountChartSources(root, ids);
  for (const panel of panels) {
    const appendix = document.createElement('details');
    appendix.className = 'analysis-depth';
    const summary = document.createElement('summary');
    summary.textContent = '完整数据表';
    appendix.append(summary);
    const records = panel.querySelectorAll('[data-appendix-table], [data-appendix]');
    for (const record of records) {
      if (!panel.contains(record)) continue;
      const section = record.parentElement;
      if (record.hasAttribute('data-appendix-table') && section.matches('.analysis-block')) {
        const heading = section.querySelector(':scope > .analysis-block-head');
        if (heading && section.children.length === 2) {
          appendix.append(section);
          continue;
        }
        if (heading) {
          const label = document.createElement('h3');
          label.textContent = heading.querySelector('h2').textContent + '明细';
          record.prepend(label);
        }
      }
      appendix.append(record);
    }
    for (const node of panel.querySelectorAll('.concept-intro:empty')) node.remove();
    if (appendix.children.length > 1) panel.append(appendix);
  }

  function showView(button, focus) {
    const exhibit = button.closest('.chart-exhibit');
    for (const tab of exhibit.querySelectorAll('[data-exhibit-view]')) {
      const selected = tab === button;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
    }
    if (focus) button.focus();
    render();
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-exhibit-view]');
    if (button && button.getAttribute('aria-selected') !== 'true') showView(button, false);
  });
  root.addEventListener('keydown', event => {
    if (!event.target.matches('[data-exhibit-view]')) return;
    const tabs = [...event.target.parentElement.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(event.target);
    const next = {ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length,
      Home: 0, End: tabs.length - 1}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    showView(tabs[next], true);
  });
  root.addEventListener('toggle', event => {
    if (event.target instanceof HTMLDetailsElement && event.target.open && event.target.closest('.analysis-depth')) {
      requestAnimationFrame(render);
    }
  }, true);
}
