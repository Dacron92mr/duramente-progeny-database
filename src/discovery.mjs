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
  const open = readPreference('duramente-guide', 'closed') === 'open';
  host.innerHTML = `<details class="discovery-overview" ${open ? 'open' : ''}>
    <summary><span>${icon('book')} 典藏导览</span><span class="overview-toggle"><span class="when-open">收起</span><span class="when-closed">展开</span>${icon('chevron-down')}</span></summary>
    <div class="discovery-body">
      <div class="discovery-intro"><h2>一匹父马，五个世代</h2><p>${years[0]} 至 ${years.at(-1)} 年出生的子嗣中，有 <a href="?quick=graded">${graded} 匹重赏冠军</a>。</p></div>
      <nav class="discovery-paths" aria-label="探索资料库"><a href="?quick=g1">认识 G1 冠军 ${icon('chevron-right')}</a><a href="?view=sire&sire=crop">比较出生世代 ${icon('chevron-right')}</a><a href="?view=pedigree">读懂母系血统 ${icon('chevron-right')}</a></nav>
    </div>
  </details>`;
  const guide = host.querySelector('details');
  guide.querySelector('summary').addEventListener('click', event => {
    event.preventDefault();
    guide.open = !guide.open;
    savePreference('duramente-guide', guide.open ? 'open' : 'closed');
  });
}

// Each topic leads with a finding and its supporting figure. Move the original
// cards so their controls, source links, IDs, and listeners keep working.
const TOPIC_FIGURES = {
  annual: ['#annualPerformance-wins', '#sireAnnualIndexChart'],
  crop: ['#sireSameAgeChart', '#sireCropGradedChart'],
  market: ['#sireMaresCoveredChart', '#sireStudFeeChart'],
  graded: ['.graded-timeline-card'],
  bms: ['#bmsCategoryScaleChart', '#bmsSireEfficiencyChart'],
  family: ['#femaleFamilyOverallChart', '#femaleFamilySexChart'],
  inbreeding: ['#crossAncestorCountChart', '#crossAncestorPerformanceChart'],
  dosage: ['#dosageScatterChart', '#dosageProfileChart'],
  farm: ['#breederMainChart', '#breederGradedChart'],
  broodmare: ['#damAgeHistogramChart', '#damAgeWinRateChart'],
  club: ['#clubSexShareChart', '#clubComparisonChart'],
};

export function organizeAnalysis(root, render) {
  if (root.dataset.organized) return;
  root.dataset.organized = 'true';
  const panels = root.querySelectorAll('[data-sire-panel], [data-pedigree-panel], [data-production-panel]');
  const topicDetails = new Map();
  for (const panel of panels) {
    const topic = panel.dataset.sirePanel || panel.dataset.pedigreePanel || panel.dataset.productionPanel;
    // The source template has a separate crop table panel for the same tab.
    if (topicDetails.has(topic)) {
      topicDetails.get(topic).append(...panel.children);
      panel.remove();
      continue;
    }
    const finding = panel.querySelector(':scope > .analysis-finding');
    const figures = document.createElement('div');
    figures.className = 'analysis-figures';
    for (const selector of TOPIC_FIGURES[topic]) {
      const card = panel.querySelector(selector)?.closest('.chart-card');
      if (card) figures.append(card);
    }
    const details = document.createElement('details');
    details.className = 'analysis-depth';
    const summary = document.createElement('summary');
    summary.textContent = '明细与资料来源';
    details.append(summary);
    for (const child of [...panel.children]) {
      if (child !== finding) details.append(child);
    }
    for (const grid of details.querySelectorAll('.chart-grid, .mini-chart-grid')) {
      if (!grid.childElementCount) grid.remove();
    }
    for (const block of details.querySelectorAll('.analysis-block')) {
      if (block.childElementCount === 1 && block.firstElementChild.matches('.analysis-block-head')) block.remove();
    }
    panel.append(figures);
    if (details.children.length > 1) panel.append(details);
    topicDetails.set(topic, details);
  }
  // Also render charts located inside a second, independently opened disclosure.
  root.addEventListener('toggle', event => {
    if (event.target instanceof HTMLDetailsElement && event.target.open && event.target.closest('.analysis-depth')) {
      requestAnimationFrame(render);
    }
  }, true);
}
