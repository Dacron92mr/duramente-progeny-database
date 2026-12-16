import {escapeHtml as h, formatNumber} from './format.mjs';
import {icon} from './icons.mjs';

const groups = [
  {key:'Annual', title:'综合年度排名', categories:['jra_nar_overall','jra_overall']},
  {key:'Juvenile', title:'两岁马排名', categories:['two_year_all','two_year_jra']},
  {key:'First', title:'首季种牡马排名', categories:['first_crop_all','first_crop_jra']},
];
const metrics = {earnings:'奖金', wins:'胜场', winner_rate:'胜马率', graded_wins:'重赏胜', ei:'EI'};
const unit = {earnings:'万日元', wins:'场', winner_rate:'%', graded_wins:'场', ei:''};

export function championBadge() {
  return `<span class="champion-badge honour-emblem">${icon('medal')}冠军</span>`;
}

function choices(id, label, field, options, selected) {
  return `<library-segments id="${id}" class="choice-control rank-choices" role="group" aria-label="${label}">${options.map(([value,text])=>
    `<button type="button" data-rank-${field}="${h(value)}" aria-pressed="${value === selected}">${text}</button>`).join('')}</library-segments>`;
}

function yearChoices(years, history, key, selected) {
  return choices('sireLeading'+key+'Year', '榜单年份', 'year', years.map(year => {
    const won = history.some(row=>row.year===year && row.rank===1);
    return [year, `${year}${won ? ` <span class="rank-year-award" aria-label="冠军年">${icon('medal')}</span>` : ''}`];
  }), selected);
}

function categoryData(category, top, history) {
  // Only the 2018–2022 crops could have raced as two-year-olds.
  const inScope = r => r.category === category &&
    (!category.startsWith('two_year_') || (r.year >= 2020 && r.year <= 2024));
  const results = top.rows.filter(inScope);
  const years = [...new Set(results.map(r=>r.year))].sort((a,b)=>a-b);
  const ranks = history.history.filter(inScope);
  const championYear = ranks.find(r=>r.rank===1)?.year;
  return {results,years,ranks,defaultYear:years.includes(championYear) ? championYear : years.at(-1)};
}

export function rankingExhibits(history, top) {
  return groups.map(group=>{
    const {key,title,categories} = group;
    const first = key==='First';
    const {years,ranks,defaultYear} = categoryData(categories[0],top,history);
    const id = 'sireLeading'+key;
    const options = Object.entries(metrics).filter(([key])=>!first || key !== 'graded_wins');
    return `<section class="leading-ranking-group" data-rank-group="${key}">
      <header class="ranking-head"><h3>${title}${first ? ' <small lang="en">First Season Sire</small>' : ''}</h3>
      ${choices(id+'Category','排名范围','category',[[categories[0],'全部 JRA＋NAR'],[categories[1],'中央 JRA']],categories[0])}</header>
      ${first ? '' : yearChoices(years,ranks,key,defaultYear)}
      <div class="ranking-exhibit${first ? ' first-season-ranking-group' : ''}">
        ${first ? '' : `<article class="ranking-trend chart-card"><h4>ドゥラメンテ历年名次</h4>
          <div class="rank-season" data-selected-season></div>
          <div class="chart-canvas" id="${id}RankChart"></div></article>`}
        <article class="ranking-board chart-card">
          <header><h4 data-ranking-title></h4>${choices(id+'Metric','前十名比较指标','metric',options,'earnings')}</header>
          <div data-ranking-results id="${first ? 'firstSeasonSireChart' : id+'Top10Chart'}"></div>
          <footer data-ranking-source></footer>
        </article>
      </div>
    </section>`;
  }).join('');
}

const earningsFormat = new Intl.NumberFormat('en-US', {minimumFractionDigits:1, maximumFractionDigits:1});
function metricValue(value, field) {
  if (!Number.isFinite(value)) return '—';
  if (field==='winner_rate') return formatNumber(value*100,1)+'%';
  if (field==='ei') return value.toFixed(2);
  return field === 'earnings' ? earningsFormat.format(value) : formatNumber(value,0);
}

function rankTable(rows, metric) {
  if (!rows.length) return '<p>此年榜单尚待收录。</p>';
  const peak = Math.max(0,...rows.map(r=>r[metric] ?? 0));
  const heading = metrics[metric]+(unit[metric] && metric!=='winner_rate' ? ' · '+unit[metric] : '');
  return `<table class="sire-board-table" data-metric="${metric}"><thead><tr><th scope="col">名次</th><th scope="col">种牡马</th><th scope="col">${heading}</th></tr></thead>
    <tbody>${rows.map(row=>{
      const value = row[metric];
      const fill = Number.isFinite(value) && peak>0 ? 100*value/peak : 0;
      return `<tr${row.sire==='ドゥラメンテ' ? ' class="is-duramente"' : ''}>
        <td>${row.rank}</td><th scope="row"><span lang="ja">${h(row.sire)}</span>${row.rank===1 ? championBadge() : ''}</th>
        <td><span class="rank-measure"><span class="rank-bar-meter" aria-hidden="true"><i style="width:${fill}%"></i></span><span class="rank-value">${metricValue(value,metric)}</span></span></td>
      </tr>`;
    }).join('')}</tbody></table>`;
}

function selected(root, field) {
  return root.querySelector(`[data-rank-${field}][aria-pressed="true"]`)?.getAttribute('data-rank-'+field);
}

export function mountSireRankings(root, history, top, drawTrend) {
  const redraw = [];
  for (const group of groups) {
    const el = root.querySelector(`[data-rank-group="${group.key}"]`);
    const first = group.key==='First';
    const render = (changed='')=>{
      const category = selected(el,'category');
      const metric = selected(el,'metric');
      const {years,ranks,results,defaultYear} = categoryData(category,top,history);
      const previous = Number(selected(el,'year'));
      const year = years.includes(previous) ? previous : defaultYear;
      if (!first && changed==='category') {
        const old = el.querySelector('[data-rank-year]')?.parentElement;
        const yearsMarkup = yearChoices(years,ranks,group.key,year);
        if (old) old.outerHTML = yearsMarkup;
        else el.querySelector('.ranking-head').insertAdjacentHTML('afterend',yearsMarkup);
      }
      const rows = results.filter(row=>row.year===year).sort((a,b)=>a.rank-b.rank).slice(0,10);
      el.querySelector('[data-ranking-title]').textContent = `${year ?? ''} 年前十名`;
      el.querySelector('[data-ranking-results]').innerHTML = rankTable(rows,metric);
      const source = rows[0];
      const sire = ranks.find(r=>r.year===year);
      if (!first) {
        const rank = sire?.rank === 1 ? championBadge() : sire ? `第 ${sire.rank} 名` : '未上榜';
        const value = sire && Number.isFinite(sire[metric]) ? metricValue(sire[metric],metric) : '';
        const suffix = metric === 'winner_rate' ? '' : unit[metric];
        el.querySelector('[data-selected-season]').innerHTML =
          `<strong>${year} 年</strong><span>${rank}</span>${value ? `<span>${metrics[metric]} ${value}${suffix}</span>` : ''}`;
      }
      el.querySelector('[data-ranking-source]').innerHTML = source ?
        `<a href="${h(source.source_url)}" target="_blank" rel="noreferrer">${h(source.source_name?.startsWith('netkeiba') ? 'netkeiba' : 'JBIS')}${icon('external')}</a>
         <span>按公布名次排列${Number(String(source.retrieved_at).slice(0,4))===year ? ' · 截至 '+h(source.retrieved_at.slice(0,10)) : ''}</span>` : '';
      if (!first && changed!=='metric') drawTrend(group.key,years,ranks,year);
    };
    el.addEventListener('click',e=>{
      const button = e.target.closest('library-segments > button');
      if (!button || button.getAttribute('aria-pressed')==='true') return;
      const field = ['category','year','metric'].find(k=>button.hasAttribute('data-rank-'+k));
      if (!field) return;
      for (const peer of button.parentElement.children) peer.setAttribute('aria-pressed',String(peer===button));
      render(field);
    });
    render();
    if (!first) redraw.push(()=>{
      const {years,ranks}=categoryData(selected(el,'category'),top,history);
      drawTrend(group.key,years,ranks,Number(selected(el,'year')));
    });
  }
  return ()=>redraw.forEach(draw=>draw());
}
