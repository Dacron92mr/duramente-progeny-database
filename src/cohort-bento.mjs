import { renderResearchSection } from './research-rendering.mjs';
import { escapeHtml } from './format.mjs';
import { icon } from './icons.mjs';

const metrics = {
  age:      { label: '同龄累计', title: '每百匹产驹累计胜场', unit: '胜 / 百匹', digits: 1 },
  winners:  { label: '胜马率', title: '胜马占全世代产驹的比例', unit: '%', digits: 1 },
  earnings: { label: '奖金', title: '世代累计奖金', unit: '亿日元', digits: 2 },
  awd:      { label: 'AWD', title: '平均获胜距离', unit: '米', digits: 0 },
};

export function cohortReadings(profile, awd, metric, age, cutoffYear) {
  const development = new Map(profile.crop_development.filter(row => Number(row.age) === age)
    .map(row => [String(row.crop), row]));
  const distances = new Map(awd.by_crop.map(row => [String(row.label), row]));
  return [...profile.crops].sort((a,b) => Number(a.label) - Number(b.label)).map(crop => {
    const year = String(crop.label);
    const complete = Number(year) + age < cutoffYear;
    const distance = distances.get(year);
    let value;
    if (metric === 'age') value = complete ? development.get(year)?.cumulative_wins_per_100_foals : null;
    if (metric === 'winners' && crop.foals && Number.isFinite(crop.winners)) value = crop.winners / crop.foals * 100;
    if (metric === 'earnings' && Number.isFinite(crop.total_earnings)) value = crop.total_earnings / 10000;
    if (metric === 'awd' && distance?.wins) value = distance.overall_awd;
    let note = '';
    if (!Number.isFinite(value)) note = metric === 'age' && !complete ? '未满比较年龄' : '缺少记录';
    return {year, value: Number.isFinite(value) ? value : null, note, representative: crop.representatives?.[0]?.name};
  });
}

export function renderCohortExhibit(profile, colors) {
  const choices = Object.entries(metrics).map(([key,{label}]) => {
    const active = key === 'age';
    return `<button type="button" id="crop-exhibit-tab-${key}" role="tab" data-cohort-metric="${key}"
      aria-selected="${active}" aria-controls="cohort-bento-grid" tabindex="${active ? 0 : -1}">${label}</button>`;
  }).join('');
  const cards = [...profile.crops].sort((a,b) => Number(a.label) - Number(b.label)).map(crop => {
    const year = escapeHtml(crop.label);
    const horse = escapeHtml(crop.representatives?.[0]?.name || '');
    return `<button type="button" class="cohort-card" data-progeny-filter-key="year" data-progeny-filter-value="${year}"
        style="--cohort-color:${colors[crop.label]}" data-link-purpose="drill">
      <span class="cohort-card-top"><span class="cohort-year"><i></i>${year}</span>${icon('chevron-right')}</span>
      <span class="cohort-reading" aria-hidden="true"><strong></strong><small></small></span>
      <span class="cohort-meter" aria-hidden="true"><i></i></span>
      ${horse ? `<span class="cohort-horse" lang="ja" title="${horse}">${horse}</span>` : ''}
    </button>`;
  }).join('');
  return `<section id="crop-exhibit" class="cohort-exhibit" aria-labelledby="cohort-heading">
    <div class="exhibit-heading"><h2 id="cohort-heading">五个出生世代</h2>
      <library-segments class="exhibit-choices" role="tablist" aria-label="世代指标">${choices}</library-segments>
    </div>
    ${renderResearchSection('cohort')}
    <div class="cohort-caption"><span data-cohort-caption></span><label class="cohort-age">
      <select id="sireSameAge" aria-label="比较截至年龄"><option value="3">3 岁末</option><option value="4">4 岁末</option><option value="5">5 岁末</option></select></label></div>
    <div id="cohort-bento-grid" class="cohort-grid-cards" role="tabpanel" aria-labelledby="crop-exhibit-tab-age">${cards}</div>
  </section>`;
}

export function mountCohortExhibit(root, profile, awd, cutoffYear) {
  const grid = root.querySelector('[role="tabpanel"]');
  const cards = [...grid.querySelectorAll('.cohort-card')];
  const tabs = [...root.querySelectorAll('[data-cohort-metric]')];
  const age = root.querySelector('#sireSameAge');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const displayed = new Map();
  let metric = 'age';
  let frame;

  function update(animate) {
    cancelAnimationFrame(frame);
    const spec = metrics[metric];
    const readings = cohortReadings(profile, awd, metric, Number(age.value), cutoffYear);
    const ceiling = metric === 'winners' ? 100 : Math.max(1,...readings.map(row => row.value ?? 0));
    const format = new Intl.NumberFormat('zh-CN', {minimumFractionDigits:spec.digits, maximumFractionDigits:spec.digits});
    root.querySelector('[data-cohort-caption]').textContent = spec.title;
    age.parentElement.hidden = metric !== 'age';
    const numbers = readings.map(({year,value,note,representative}, i) => {
      const card = cards[i];
      const number = card.querySelector('.cohort-reading strong');
      const text = value === null ? '—' : format.format(value);
      number.textContent = text;
      card.querySelector('.cohort-reading small').textContent = note || spec.unit;
      card.querySelector('.cohort-meter i').style.transform = `scaleX(${(value ?? 0) / ceiling})`;
      card.setAttribute('aria-label', [year+' 年出生', spec.title, note || (text + spec.unit), representative, '查看该世代产驹'].filter(Boolean).join('，'));
      return {year, value, number, start: displayed.get(year) ?? 0};
    });
    const startTime = performance.now();
    function draw(now) {
      const fraction = animate && !reduced.matches ? Math.min(1, Math.max(0,(now - startTime) / 420)) : 1;
      const ease = 1 - (1-fraction)**3;
      for (const {year,value,number,start} of numbers) {
        if (value === null) { displayed.delete(year); continue; }
        const current = fraction === 1 ? value : start + (value - start) * ease;
        displayed.set(year,current);
        number.textContent = format.format(current);
      }
      if (fraction < 1) frame = requestAnimationFrame(draw);
    }
    draw(startTime);
  }

  function select(tab) {
    if (metric === tab.dataset.cohortMetric) return;
    metric = tab.dataset.cohortMetric;
    for (const peer of tabs) {
      peer.setAttribute('aria-selected',String(peer === tab));
      peer.tabIndex = peer === tab ? 0 : -1;
    }
    grid.setAttribute('aria-labelledby',tab.id);
    update(true);
  }
  for (const [index,tab] of tabs.entries()) {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', event => {
      const next = {Home:0, End:tabs.length-1, ArrowLeft:(index+tabs.length-1)%tabs.length, ArrowRight:(index+1)%tabs.length}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      tabs[next].focus();
      select(tabs[next]);
    });
  }
  age.addEventListener('change',() => update(true));
  update(false);
}
