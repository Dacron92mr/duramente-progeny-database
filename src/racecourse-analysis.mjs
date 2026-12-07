import { mountChartSources } from './chart-context.mjs';
import { icon } from './icons.mjs';
import { escapeHtml as html } from './format.mjs';
import { raceLabel } from './racing-ui.mjs';

export const scopeRows = (rows, scope) => rows.filter(row => scope === 'All' || row.jurisdiction === scope);
export function surfaceSample(row, surface, minimum) {
  const sample = row.surface?.[surface];
  return sample?.starts >= minimum ? { ...sample, rate: 100 * sample.wins / sample.starts } : null;
}

const rate = (wins, starts) => starts ? `${(100 * wins / starts).toFixed(1)}%` : '—';
const names = { JRA: 'JRA 中央', NAR: 'NAR 地方', Overseas: '海外' };
const surfaceNames = { 芝: '草地', ダ: '泥地', 障: '障碍', 合成: '合成跑道' };
const countryNames = { USA:'美国', 'South Korea':'韩国', Japan:'日本', Australia:'澳大利亚', France:'法国', UK:'英国', UAE:'阿联酋', 'Hong Kong':'中国香港', 'Saudi Arabia':'沙特阿拉伯' };

export function jurisdictionOverview(rows) {
  const cards = Object.entries(names).map(([key, name]) => {
    const courses = scopeRows(rows, key);
    const starts = courses.reduce((sum, row) => sum + row.starts, 0);
    const wins = courses.reduce((sum, row) => sum + row.wins_starts, 0);
    return `<article><h3>${name}</h3><strong>${wins.toLocaleString('zh-CN')} <small>胜</small></strong>
      <p>${starts.toLocaleString('zh-CN')} 场出赛 · 胜率 ${rate(wins, starts)}</p>
      <button type="button" data-link-purpose="drill" data-jurisdiction="${key}">${key === 'Overseas' ? '查看远征马' : `查看 ${courses.length} 个赛马场`} ${icon('arrow-right')}</button></article>`;
  });
  return `<section class="jurisdiction-overview" aria-label="赛事体系汇总"><div class="jurisdiction-cards">${cards.join('')}</div></section>`;
}

function overseasHistory(records) {
  const groups = new Map();
  const latestFirst = [...records].sort((a, b) => String(b.race_date || '').localeCompare(a.race_date || ''));
  for (const race of latestFirst) {
    if (!groups.has(race.horse_id)) groups.set(race.horse_id, []);
    groups.get(race.horse_id).push(race);
  }
  const horses = [...groups].map(([id, races]) => {
    const horse = races[0];
    const items = races.map(race => `<li>
      <time>${html(race.race_date || '日期未详')}</time>
      <div><strong>${raceLabel(race.race_name)}</strong><small>${html(countryNames[race.country] || race.country || '地区未详')} · ${html(race.course)} · ${html(surfaceNames[race.surface] || '场地未详')}${race.distance_m ? ` ${race.distance_m}m` : ''}</small></div>
      <span class="race-result">${Number.isInteger(race.finish) && race.finish > 0 ? `第 ${race.finish} 名` : '无正式名次'}</span>
      ${race.race_url ? `<a data-link-purpose="source" href="${html(race.race_url)}" target="_blank" rel="noopener noreferrer">赛果 ${icon('external')}</a>` : ''}
    </li>`);
    return `<article class="overseas-horse"><h3><button type="button" class="profile-explore" data-link-purpose="drill" data-overseas-horse="${html(id)}">${html(horse.name)}${horse.hkjc_name_zh ? ` · ${html(horse.hkjc_name_zh)}` : ''} ${icon('arrow-right')}</button></h3><ol>${items.join('')}</ol></article>`;
  });
  return `<section class="overseas-history"><h2>海外出赛历程</h2><p>${groups.size} 匹远征马 · 按最近一次海外出赛排列</p>${horses.join('')}</section>`;
}

function recordsTable(rows) {
  const body = rows.map(row => `<tr><th scope="row">${html(row.label)}</th><td>${row.starts}</td><td>${row.wins_starts}</td><td>${rate(row.wins_starts, row.starts)}</td><td>${rate(row.top3, row.starts)}</td></tr>`).join('');
  return `<details class="analysis-depth course-all-records"><summary>展开完整赛马场数据表 · ${rows.length} 场地</summary>
    <div class="table-wrap"><table class="analysis-table"><thead><tr><th>赛马场</th><th>出赛</th><th>胜场</th><th>胜率</th><th>前三率</th></tr></thead><tbody>${body}</tbody></table></div></details>`;
}

function surfaceOption(plotRows, surfaces, minimum) {
  return {
    research: true, legend: { top: 0 }, grid: { left: 12, right: 64, top: 45, bottom: 35, containLabel: true },
    xAxis: { type: 'value', min: 0, max: 100, axisLabel: { formatter: '{value}%' } },
    yAxis: { type: 'category', inverse: true, data: plotRows.map(row => row.label) },
    tooltip: { trigger: 'item', formatter: p => `${html(p.name)} · ${p.seriesName}<br>${p.value.toFixed(1)}%（${p.data.wins}/${p.data.starts}）` },
    series: surfaces.map(surface => ({
      name: surfaceNames[surface], type: 'bar', barMaxWidth: 14,
      itemStyle: { color: surface === '芝' ? window.DuramenteColors.ui.primary : window.DuramenteColors.ui.blue },
      data: plotRows.map(row => {
        const sample = surfaceSample(row, surface, minimum);
        return sample && { value: sample.rate, wins: sample.wins, starts: sample.starts };
      }),
      label: { show: true, position: 'right', formatter: p => p.value == null ? '' : `${p.data.wins}/${p.data.starts}` },
    })),
  };
}

function distanceOption(course) {
  const buckets = Object.entries(course?.distance || {});
  return {
    research: true, legend: { top: 0 }, grid: { left: 12, right: 28, top: 45, bottom: 50, containLabel: true },
    xAxis: { type: 'category', data: buckets.map(([distance]) => distance), axisLabel: { rotate: 25 } },
    yAxis: { type: 'value', name: '场', minInterval: 1 },
    tooltip: { trigger: 'axis', formatter: items => {
      const row = buckets[items[0].dataIndex][1];
      return `${html(items[0].axisValue)}<br>${row.starts} 场 · ${row.wins} 胜<br>胜率 ${rate(row.wins, row.starts)} · 前三率 ${rate(row.top3, row.starts)}`;
    } },
    series: [
      { name: '出赛', type: 'bar', data: buckets.map(([, row]) => row.starts), itemStyle: { color: window.DuramenteColors.ui.muted } },
      { name: '胜场', type: 'bar', data: buckets.map(([, row]) => row.wins), itemStyle: { color: window.DuramenteColors.ui.primary } },
    ],
  };
}

export function mountCourseAnalysis(root, { appendix, data, renderChart, loadCharts, openHorse, onScope }) {
  let scope = 'All';
  let minimum = 30;
  let surfaceChart;
  let distanceChart;

  function render(next = scope) {
    scope = next;
    for (const chart of [surfaceChart, distanceChart]) {
      if (chart && !chart.isDisposed()) { chart.__resizeObserver?.disconnect(); chart.dispose(); }
    }
    surfaceChart = distanceChart = null;
    root.dataset.scope = scope;
    onScope?.(scope);
    const rows = scopeRows(data.table, scope).sort((a, b) => b.starts - a.starts);
    const overseas = scope === 'Overseas';
    appendix.innerHTML = recordsTable(rows) + (overseas
      ? `<details class="study-method"><summary>海外场地与记录说明</summary><p>合成跑道独立于草地和泥地。Pakenham Synthetic、Ballarat Synthetic 依据 Racing Australia 场地目录分类。</p><a data-link-purpose="source" href="https://racingaustralia.horse/FAQ/Track-Information.aspx" target="_blank" rel="noopener noreferrer">Racing Australia 场地目录 ${icon('external')}</a></details>`
      : '');
    mountChartSources(appendix, ['racecourse']);

    if (scope === 'All') {
      root.replaceChildren();
      return;
    }
    if (overseas) {
      root.innerHTML = overseasHistory(data.overseas_history || []);
      for (const button of root.querySelectorAll('[data-overseas-horse]')) button.onclick = () => openHorse(button.dataset.overseasHorse);
      return;
    }

    if(!window.echarts) {
      root.innerHTML='<p role="status">正在展开对比图…</p>';
      const requested=scope;
      return loadCharts().then(()=>{if(scope===requested)render(scope);}).catch(()=>{
        if(scope!==requested)return;
        root.innerHTML='<button type="button">重新加载对比图</button>';
        root.firstElementChild.onclick=()=>render(requested);
      });
    }
    const surfaces = ['芝', 'ダ'].filter(surface => rows.some(row => surfaceSample(row, surface, minimum)));
    const plotRows = rows.filter(row => surfaces.some(surface => surfaceSample(row, surface, minimum)));
    const morioka = scope === 'NAR' && rows.find(row => row.label === '盛岡')?.surface?.芝;
    root.innerHTML = `<div class="course-analysis-heading"><h2>${names[scope]}赛马场</h2>
      <label>排行最低出赛 <select id="courseMinStarts">${[1, 10, 30, 100].map(n => `<option value="${n}"${minimum === n ? ' selected' : ''}>${n} 场</option>`).join('')}</select></label></div>
      <article class="chart-card course-comparison"><div class="chart-card-head"><h3>赛场规模与效率</h3><library-segments class="course-ranking-options exhibit-choices" role="group" aria-label="赛马场排行指标"></library-segments></div><div id="racecourseComparison"></div></article>
      <article class="chart-card"><div class="chart-card-head"><h3>草地与泥地胜率</h3><p>每一条标出胜场与出赛数，仅比较同一场地类型满 ${minimum} 场的样本。</p></div>
        ${plotRows.length ? '<div id="racecourseSurfaceChart" class="chart"></div>' : '<p class="empty-note">这个门槛下的样本不足，可以调低最低出赛数。</p>'}
        ${morioka ? `<p class="morioka-turf">盛冈草地 · ${morioka.starts} 场 ${morioka.wins} 胜，胜率 ${rate(morioka.wins, morioka.starts)}。</p>` : ''}</article>
      <article class="chart-card"><div class="chart-card-head"><h3>距离表现</h3><label>赛马场 <select id="racecourseDistanceCourse">${rows.map(row => `<option value="${html(row.label)}">${html(row.label)}</option>`).join('')}</select></label></div><div id="racecourseDistanceChart" class="chart"></div></article>`;

    root.querySelector('#courseMinStarts').onchange = event => {
      minimum = Number(event.target.value);
      render();
      root.querySelector('#courseMinStarts').focus({ preventScroll: true });
    };
    window.DuramenteAnalysis.racecourses(rows, minimum, 'racecourseComparison');
    if (plotRows.length) {
      root.querySelector('#racecourseSurfaceChart').style.height = `${Math.max(300, plotRows.length * (surfaces.length === 2 ? 48 : 30) + 95)}px`;
      surfaceChart = renderChart('racecourseSurfaceChart', surfaceOption(plotRows, surfaces, minimum));
    }
    const select = root.querySelector('#racecourseDistanceCourse');
    const drawDistance = () => {
      // renderChart replaces the previous instance registered for this element.
      distanceChart = renderChart('racecourseDistanceChart', distanceOption(rows.find(row => row.label === select.value)));
    };
    select.onchange = drawDistance;
    drawDistance();
  }

  return { render };
}
