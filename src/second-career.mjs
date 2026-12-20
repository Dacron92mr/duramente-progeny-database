import { careerLabels, careerOf, careerTimeline, verifiedCareer } from './career-categories.mjs';
import { horseSearchRank, normalizeSearch } from './filtering.mjs';
import { escapeHtml as html, uiValue } from './format.mjs';
import { icon } from './icons.mjs';
import { achievementBadge } from './racing-ui.mjs';
import { choiceField } from './segmented-control.mjs';

const pageSize = 20;
const shortRole = { leading: '诱导马', teaser: '试情马' };
const groups = Object.keys(careerLabels);
const jobs = groups.filter(key => !['stallion', 'broodmare'].includes(key));
const rank = horse => ({G1: 1, G2: 2, G3: 3, Listed: 4, Open: 5})[horse.achievement_class] || 6;
const earningsOrder = (a,b) => Number(b.horse.earnings_netkeiba) - Number(a.horse.earnings_netkeiba) || a.horse.id - b.horse.id;

export function secondCareerRoster(horses, catalog, summaries) {
  const byRole = Object.fromEntries(groups.map(key => [key, []]));
  for (const horse of horses) {
    const record = verifiedCareer(horse, catalog);
    const role = careerOf(horse, record);
    if (!byRole[role]) continue;
    const stats = summaries[horse.id];
    const events = careerTimeline(record?.events);
    byRole[role].push({horse, role, record, events, stats: stats?.netkeiba_id === horse.netkeiba_id ? stats : {}});
  }
  byRole.stallion.sort((a,b) => a.horse.id - b.horse.id);
  byRole.broodmare.sort((a,b) => rank(a.horse) - rank(b.horse) || earningsOrder(a,b));
  const stars = byRole.broodmare.filter(row => rank(row.horse) <= 3 &&
    (row.stats.covers || row.stats.foals || row.stats.report)).slice(0,8);
  const outside = jobs.flatMap(key => byRole[key].sort((a,b) => b.events[0].date.localeCompare(a.events[0].date)));
  // Announcements and auction results do not imply a recorded covering.
  const registered = byRole.broodmare.filter(row => row.horse.breeding_role === 'Progeny Record');
  const notices = byRole.broodmare.filter(row => row.horse.breeding_role !== 'Progeny Record');
  return {byRole, outside, stars, registered, notices};
}

export function marePage(rows, query, requested = 1) {
  const q = normalizeSearch(query);
  const matches = q ? rows.filter(({horse,stats}) => horseSearchRank(horse, q) < 3 ||
    [stats.partner, stats.foal_sire].some(name => normalizeSearch(name).includes(q))) : rows;
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const page = Math.min(pages, Math.max(1, requested));
  return {page, pages, total: matches.length, rows: matches.slice((page - 1) * pageSize, page * pageSize)};
}

function badge({horse}) {
  const level = horse.major_win_grade || horse.achievement_class;
  return achievementBadge(level, uiValue(level, 'achievement'));
}

function identity({horse, stats}, english = false) {
  const names = [stats.zh, english && horse.name_en?.replaceAll("'",'’')].filter(Boolean);
  return `<span class="sc-name"><strong lang="ja">${html(horse.name)}</strong>
    ${names.length ? `<small>${html(names.join(' · '))}</small>` : ''}</span>`;
}

function source(event, label = '出处') {
  if (!event?.source_url?.startsWith('https://')) return '';
  return `<a class="sc-source" href="${html(event.source_url)}" target="_blank" rel="noopener noreferrer"
    title="${html(event.source_name)}" aria-label="${html(label + ' · ' + event.source_name)}">${html(label)} ${icon('external')}</a>`;
}

function time(event) {
  return `<time datetime="${html(event.date)}">${html(event.date.replaceAll('-', '.'))}${event.date_kind === 'publication' ? ' 发布' : ''}</time>`;
}

// The name button stretches across the card. Source links remain distinct keyboard targets.
function card(row, content, footer, tag = badge(row), history = '') {
  return `<article class="sc-card" data-role="${row.role}">
    <div class="sc-top"><button type="button" class="sc-open" data-career-horse="${row.horse.id}">${identity(row, row.role === 'stallion')}</button>${tag}</div>
    ${content}
    <footer>${footer}</footer>${history}
  </article>`;
}

function stallionCard(row) {
  const {record, stats, events} = row;
  const farm = events.find(e => e.organization);
  const latest = events[0];
  const when = record?.first_season ? `${record.season_status === 'planned' ? '预定 ' : ''}${record.first_season} 年起供用` : '';
  const fee = stats.fee === 'プライベート' ? '非公开' : stats.fee?.replace('万円',' 万日元').replace('（受胎条件）','').replace('（可免费返配）','');
  const place = [farm?.organization, farm?.location].filter(Boolean).join(' · ');
  const season = record?.first_season === stats.fee_year ? '首季' : stats.fee_year + ' 年';
  const terms = [when, fee && `${season}配种费 ${fee}`].filter(Boolean);
  const feeNotice = stats.source_url ? stats : events.find(e => e.event_kind === 'stud_fee');
  const story = events.find(e => e.event_kind !== 'stud_fee') || latest;
  return card(row, `<div class="sc-position">${html(place)}</div>
    <div class="sc-terms">${terms.map(term => `<span>${html(term)}</span>`).join('')}</div>
    ${story ? `<p>${html(story.summary)}</p>` : ''}`,
    story ? `${time(story)}<span>${feeNotice && feeNotice.source_url !== story?.source_url ? source(feeNotice, '配种费') : ''}${source(story)}</span>` : '');
}

function historyPanel(events) {
  if (events.length < 2) return '';
  return `<details class="sc-history"><summary>全部 ${events.length} 条履历</summary>
    <ol>${events.map(e => `<li><div>${time(e)}${e.status === 'announced' ? ' · 已公布计划' : ''}${source(e)}</div>
      ${e.competition_name ? `<small>马术名 · ${html(e.competition_name)}</small> ` : ''}
      ${e.competition ? `<strong>${html(e.competition)}</strong>` : ''}
      <p>${html(e.summary)}</p></li>`).join('')}</ol></details>`;
}

export function jobCard(row) {
  const {role, events} = row;
  const event = events[0];
  const reporter = row.record.events.find(e => e.organization_relation === 'reported_by' && e.organization);
  const official = events.find(e => e.organization && e.organization_relation !== 'reported_by');
  const venue = role === 'leading' ? [events.find(e => e.role === 'leading' && e.location?.includes('赛马场'))?.location, official?.organization]
    : [official?.organization || event.organization || event.location];
  if (role === 'university_equestrian' && reporter) {
    venue.unshift(reporter.organization + ' 分享');
  }
  const names = [...new Set(events.map(e => e.competition_name).filter(Boolean))];
  const competition = events.find(e => e.competition)?.competition;
  const detail = [names.length && '马术名 ' + names.join(' / '), competition].filter(Boolean);
  const label = (event.status === 'announced' ? '预定 · ' : '') + (shortRole[role] || careerLabels[role]);
  return card(row, `<div class="sc-position">${html(venue.filter(Boolean).join(' · ') || '骑乘近况')}</div>
    ${detail.length ? `<small class="sc-details">${html(detail.join(' · '))}</small>` : ''}
    <p>${html(event.summary)}</p>`, time(event) + source(event),
    `<span class="sc-role">${html(label)}</span>`, historyPanel(events));
}

function foalDescription(s) {
  const sex = ({'♂':'牡驹','♀':'牝驹','牡':'牡驹','牝':'牝驹'})[s.foal_sex] || '幼驹';
  const father = s.foal_sire ? `父 <span lang="ja">${html(s.foal_sire)}</span><span class="sc-sex">（${sex}）</span>` : sex;
  return father + (s.neonatal_loss ? ' · 出生后不久离世' : '');
}

function latestCover(s) {
  return s.partner ? `${s.year} 年 · <span lang="ja">${html(s.partner)}</span>` : '首季配种记录待更新';
}

export function starCard(row) {
  const s = row.stats;
  const arrival = s.placement_farm && !s.partner
    ? `<div><dt>入繁牧场</dt><dd>${s.placement_year} 年入驻${html(s.placement_farm)}</dd></div>` : '';
  const birth = s.foal_year
    ? `<div><dt>最新生产</dt><dd>${s.foal_year} 年 · ${foalDescription(s)}</dd></div>` : '';
  const placement = s.placement_source ? source({source_url:s.placement_source,source_name:'JRA'},'JRA') : '';
  return card(row, `<dl class="sc-breeding">${arrival}${birth}
    <div><dt>最新配种</dt><dd>${latestCover(s)}</dd></div></dl>
    ${s.report ? `<p class="sc-note">${html(s.report)}</p>` : ''}`,
    `<span>${s.foals ? `已产 ${s.foals} 匹` : '尚无产驹记录'}</span>
    <span>${placement}${s.source ? source({source_url:s.source,source_name:'牧场消息'},'牧场') : icon('arrow-right')}</span>`);
}

export function mareRow(row) {
  const {horse,stats:s} = row;
  const status = ({'死亡':'已故','輸出':'已出口','転売不明':'结束登记','用途変更':'已转用途'})[s.closed];
  const birth = s.foals ? `已产 ${s.foals} 匹 · ${foalDescription(s)}` : '尚无产驹记录';
  return `<button type="button" class="sc-row" data-career-horse="${horse.id}">${identity(row)}
    <span>${badge(row)}</span>
    <span class="sc-partner"><small>最新配种</small>${latestCover(s)}</span>
    <span class="sc-foals"><small>产驹记录</small>${birth}${status ? ` · ${status}` : ''}</span></button>`;
}

function breedingNotices(rows) {
  if (!rows.length) return '';
  return `<aside class="sc-notices"><h3>入繁消息与拍卖</h3>${rows.map(({horse,events}) =>
    `<button type="button" data-career-horse="${horse.id}"><span lang="ja">${html(horse.name)}</span>
      <small>${events[0]?.role === 'broodmare_sale' ? '拍卖成交' : '去向公布'}</small>${icon('arrow-right')}</button>`).join('')}</aside>`;
}

function scrollToSection(node) {
  node.scrollIntoView({block:'start', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
}

export function mountSecondCareer(root, {horses,catalog,summaries,openHorse}) {
  const {byRole, outside, stars, registered, notices} = secondCareerRoster(horses, catalog, summaries);
  const counts = groups.filter(key => byRole[key].length).map(key => `<button type="button" data-career-group="${key}">
    <strong>${byRole[key].length}</strong><span>${careerLabels[key]}</span></button>`);
  const options = [['all','全部'], ...jobs.filter(key => byRole[key].length).map(key => [key,shortRole[key] || careerLabels[key]])];
  root.innerHTML = `<header class="sc-intro"><h1 id="careerTitle">第二马生</h1>
    <p>离开跑道之后，有的在牧场迎来第一匹小驹，有的回到熟悉的赛场，为后辈领路。</p></header>
    <nav class="sc-overview" aria-label="按去向浏览">${counts.join('')}</nav>
    <section id="secondStallions"><h2>种牡马</h2>
      <div class="sc-grid">${byRole.stallion.map(stallionCard).join('')}</div></section>
    <section id="secondJobs"><div class="sc-heading"><h2>赛场之外的新岗位</h2>
      ${choiceField('secondRole','赛场之外的新岗位',options)}</div>
      <div class="sc-grid" data-jobs>${outside.map(jobCard).join('')}</div></section>
    <section id="secondMares"><h2>明星繁殖母马</h2>
      <div class="sc-grid sc-stars">${stars.map(starCard).join('')}</div>
      <div class="sc-directory"><div class="sc-heading"><h3>全部繁殖牝马名录</h3>
        <label>${icon('search')}<input type="search" aria-label="搜索繁殖牝马或配种对象" placeholder="马名、花名或配种对象" autocomplete="off"></label></div>
        <div class="sc-list"><div class="sc-row sc-columns" aria-hidden="true"><span>马名</span><span>最高成就</span>
          <span>最新配种</span><span>产驹记录</span></div><div data-mares></div>
          <div class="sc-pager"><span role="status" aria-live="polite"></span>
            <button type="button" data-page="-1">上一页</button><button type="button" data-page="1">下一页</button></div>
        </div></div>
      ${breedingNotices(notices)}
    </section>`;

  const role = root.querySelector('#secondRole');
  const jobsGrid = root.querySelector('[data-jobs]');
  const query = root.querySelector('input');
  const directory = root.querySelector('.sc-directory');
  const pager = directory.querySelector('.sc-pager');
  let page = 1;

  function showJobs(key) {
    role.value = key;
    jobsGrid.innerHTML = (key === 'all' ? outside : byRole[key]).map(jobCard).join('');
  }
  function showMares(n) {
    const result = marePage(registered, query.value, n);
    page = result.page;
    directory.querySelector('[data-mares]').innerHTML = result.rows.map(mareRow).join('') || '<p>没有找到匹配的繁殖牝马</p>';
    pager.querySelector('[role=status]').textContent = `${result.total} 匹 · 第 ${page} / ${result.pages} 页`;
    pager.querySelector('[data-page="-1"]').disabled = page === 1;
    pager.querySelector('[data-page="1"]').disabled = page === result.pages;
  }
  showMares(1);
  role.addEventListener('change', () => showJobs(role.value));
  query.addEventListener('input', () => showMares(1));
  root.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    const {careerGroup, careerHorse, page:delta} = button.dataset;
    if (careerGroup) {
      if (jobs.includes(careerGroup)) showJobs(careerGroup);
      const id = careerGroup === 'stallion' ? 'secondStallions' : careerGroup === 'broodmare' ? 'secondMares' : 'secondJobs';
      scrollToSection(root.querySelector('#' + id));
    } else if (careerHorse) openHorse(careerHorse, {trigger:button});
    else if (delta) {
      showMares(page + Number(delta));
      scrollToSection(directory);
    }
  });
}
