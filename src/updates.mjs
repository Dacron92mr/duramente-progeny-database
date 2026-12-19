import { dateText, syncTime, xPost, sourceCredit } from './news-source.mjs';
import { submissionButton } from './news-submission.mjs';
import { icon } from './icons.mjs';
import { escapeHtml as h } from './format.mjs';
import { raceReference, referenceLink } from './race-references.mjs';
import { finishBadge, raceLabel } from './racing-ui.mjs';

export { syncTime } from './news-source.mjs';

const categories = { race: '赛果', news: '现况', career: '退役与繁殖', x: '推特动态' };
const legacyCategory = { race: 'race', news: 'news', career: 'career', breeding: 'career', registration: 'career', affiliation: 'news' };
const categoryOf = e => e.category || legacyCategory[e.type] || 'news';
const publicationOnly = e => e.date_kind === 'publication' || (!e.event_date && !e.event_period && Boolean(e.published_at));
const dayOf = e => publicationOnly(e) ? (syncTime(e.published_at)?.day || '') : String(e.event_date || e.event_period || '').slice(0,10);
function evidenceUrl(e) {
  try {
    const url = new URL(e.source_url);
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch { return null; }
}

function sourceLabel(e, url) {
  const host = url?.hostname || '';
  const credit = sourceCredit(e.source_name || e.author_handle || e.handle, xPost(url));
  if (credit) return credit;
  for (const [pattern, label] of [[/netkeiba\.com$/, 'netkeiba'], [/jbis\.or\.jp$/, 'JBIS'], [/jra\.(jp|go\.jp)$/, 'JRA'], [/keiba\.go\.jp$/, 'NAR']]) {
    if (pattern.test(host)) return label;
  }
  return host.replace(/^www\./, '');
}

const searchable = value => value.normalize('NFKC').toLowerCase().trim();
export function streamFor(value) {
  if (value === 'archive' || value === 'news') return 'news';
  if (value === 'regular' || value === 'races') return 'races';
  return 'all'; // Includes the old featured feed.
}

export function raceResults(index) {
  return Object.entries(index).flatMap(([horse_id, [horse_name, races]]) => races.map(
    ([event_date, race_id, course, surface, distance_m, race_name, placing, url]) => ({
      horse_id, horse_name, race_id, course, surface, distance_m, race_name, placing, event_date,
      id: `${horse_id}:race:${race_id}`, type: 'race', category: 'race',
      source_url: url === undefined && race_id ? `https://db.netkeiba.com/race/${race_id}/` : url,
    })
  )).sort((a, b) => (b.event_date || '').localeCompare(a.event_date || '') || String(b.race_id).localeCompare(String(a.race_id)));
}

function raceText(event) {
  const surface = ({ '芝':'草', 'ダ':'泥', '障':'障碍' })[event.surface] || event.surface;
  const track = [surface, event.distance_m && `${event.distance_m}m`].filter(Boolean).join(' ');
  const name = raceReference(event)?.name || event.race_name;
  const status = { '取': '取消出赛', '除': '竞走除外', '中': '竞走中止', '不': '不成立' };
  const placing = typeof event.placing === 'number' ? `${event.placing}着` : status[event.placing] || event.placing;
  return [event.course, track, name, placing];
}

export function filterUpdates(events, { date = '', horse = '', category = '', type = '', stream = 'all', history = false, year = '', q = '' } = {}) {
  const mode = streamFor(stream);
  const keyword = searchable(q);
  return events.filter(e => {
    const race = categoryOf(e) === 'race';
    if (mode === 'all' && !history && e.historical) return false;
    if ((mode === 'news' && race) || (mode === 'races' && !race)) return false;
    if ((horse && String(e.horse_id) !== String(horse)) || (category && categoryOf(e) !== category) ||
        (type && e.type !== type) || (year && !dayOf(e).startsWith(year)) || (date && dayOf(e) !== date)) return false;
    return !keyword || searchable([e.horse_name, e.title, e.source_name, ...(race ? raceText(e) : [])].join(' ')).includes(keyword);
  });
}

function raceSummary(event, compact = false) {
  if (!event.race_name) return raceLabel(event.title);
  const [course, track, name, placing] = raceText(event);
  const location = compact ? [] : [course && h(course), track && h(track)];
  return [...location, raceLabel(name), placing && finishBadge(event.placing, placing, 'result-place')].filter(Boolean).join(' · ');
}

// Keep ordinary dates intact and bound the DOM even on a day with thousands of backfills.
export function datePages(events, maxRows = 30, maxDays = 5) {
  const groups = new Map();
  for (const e of events) {
    const day = dayOf(e);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(e);
  }
  const pages = [];
  let page = [], days = 0;
  for (const group of groups.values()) {
    if (page.length && (days >= maxDays || page.length + group.length > maxRows)) {
      pages.push(page); page = []; days = 0;
    }
    for (let offset = 0; offset < group.length; offset += maxRows) {
      if (offset) { pages.push(page); page = []; days = 0; }
      page.push(...group.slice(offset, offset + maxRows)); days++;
    }
  }
  if (page.length) pages.push(page);
  return pages;
}

function additionalSources(event, primary) {
  const seen = new Set([primary?.href]);
  return (event.supporting_sources || []).map(link => {
    const url = evidenceUrl({source_url: link});
    if (url?.protocol !== 'https:' || seen.has(url.href)) return '';
    seen.add(url.href);
    const label = url.hostname === 'uma-furusato.com' ? '牧场访谈' : sourceLabel({}, url);
    return `<a class="update-source" data-link-purpose="source" href="${h(url.href)}" target="_blank" rel="noopener noreferrer">${h(label)} ${icon('external')}</a>`;
  }).join('');
}

export function updateRows(events, { archive = false } = {}) {
  let lastDay;
  return events.map(e => {
    const day = dayOf(e), category = categoryOf(e), url = evidenceUrl(e), credit = sourceLabel(e, url);
    const heading = day !== lastDay ? `<h2 class="update-day">${day ? `<time datetime="${h(day)}">${h(dateText(day))}</time>` : '日期待考'}</h2>` : '';
    lastDay = day;
    const social = xPost(url);
    const source = url ? `<a class="update-source" data-link-purpose="source" href="${h(url.href)}" target="_blank" rel="noopener noreferrer">${social ? '查看原帖' : '来源'} ${icon('external')}</a>` : '';
    const sourceMark = credit && (social || category === 'news') ? `<span class="source-mark">${icon(social ? 'social-x' : 'book')}</span>` : '';
    const published = syncTime(e.published_at)?.day;
    const publication = published ? (published === day && !publicationOnly(e) ? '当日发布' : `${social ? '原帖' : '来源'}发布于 ${dateText(published)}`) : '';
    const recorded = !day && e.recorded_at ? `收录于 ${dateText(e.recorded_at.slice(0,10))}` : '';
    const planned = syncTime(e.scheduled_for)?.day;
    const provenance = [credit, publication, planned ? `预定 · ${dateText(planned)}` : '', e.historical && !archive ? '新增历史资料' : '', e.status === 'announced' ? '已公布计划' : '', recorded].filter(Boolean).map(h).join(' · ');
    return `${heading}<article class="update-row" data-category="${h(category)}">
      <div class="update-row-meta"><a class="update-horse horse-link" data-link-purpose="drill" href="./?horse=${encodeURIComponent(e.horse_id)}&amp;profile=full">${h(e.horse_name || '单马档案')} ${icon('arrow-right')}</a><span class="update-type">${h(categories[category] || '现况')}</span></div>
      <p>${category === 'race' ? raceSummary(e) : raceLabel(e.title)}</p>
      <footer>${provenance ? `<span class="update-provenance">${sourceMark}${provenance}</span>` : ''}${source}${category === "race" ? referenceLink(e, "update-source") : ""}${additionalSources(e, url)}</footer>
    </article>`;
  }).join('');
}

export function recentEvents(events) {
  const seen = new Set();
  return events.filter(e => {
    if (!e.featured || e.historical || seen.has(e.horse_id)) return false;
    seen.add(e.horse_id); return true;
  }).slice(0, 3);
}

function sidebarItem(e) {
  const category = categoryOf(e), source = evidenceUrl(e), day = dayOf(e);
  const social = xPost(source);
  const showCredit = social || category === 'news';
  const credit = sourceLabel(e, source);
  const shortCredit = social ? credit.match(/@[\w]+/)?.[0] || credit : credit;
  const reference = showCredit && source ? `<a class="sidebar-source" href="${h(source.href)}" title="${h(credit)}" aria-label="${h(credit)} · ${social ? '查看原帖' : '查看报道'}" target="_blank" rel="noopener noreferrer">${h(shortCredit)} ${icon('external')}</a>` : h(categories[category] || '现况');
  return `<li>
    <a class="sidebar-story" data-link-purpose="drill" href="./?horse=${encodeURIComponent(e.horse_id)}&amp;profile=full"><span class="horse-link">${h(e.horse_name)} ${icon('arrow-right')}</span><small>${category === 'race' ? raceSummary(e, true) : h(e.title)}</small></a>
    <div class="sidebar-credit"><time datetime="${h(day)}">${publicationOnly(e) ? '发布 · ' : ''}${h(day.slice(5))}</time>${reference}</div>
  </li>`;
}

export async function mountRecentUpdates(host, fetchData) {
  if (!host || host.dataset.loaded) return;
  host.dataset.loaded = 'true';
  const link = `<a class="updates-all" href="./updates.html">全部动态 ${icon('arrow-right')}</a>`;
  try {
    const { events } = await fetchData('updates_recent.json');
    const recent = recentEvents(events);
    host.innerHTML = recent.length ? `<h2>精选动态</h2><ul>${recent.map(sidebarItem).join('')}</ul>${link}` : link;
  } catch { delete host.dataset.loaded; host.innerHTML = link; }
}

const syncLabels = {
  ok: '正常', success: '正常', healthy: '正常', failed: '失败', error: '失败', partial: '部分完成',
  skipped: '本次跳过', unchanged: '无变化', unavailable: '不可用', unknown: '未记录',
  published: '已发布', not_configured: '未配置', access_blocked: '访问受限', fallback: '备用名单',
};

function syncDates(meta, label = '最近成功', successCounts = []) {
  const success = syncTime(meta?.last_success_at), attempt = syncTime(meta?.last_attempt_at);
  const latest = meta?.last_attempt_status;
  const partial = success && meta.last_success_at === meta.last_attempt_at && latest === 'partial';
  const successLine = success ? [label, h(success.label), partial ? '部分完成' : ''].filter(Boolean).join(' · ') : '尚无成功同步记录';
  const counts = success && successCounts.length ? `<p>${successCounts.join(' · ')}</p>` : '';
  const showAttempt = attempt && !partial && (!success || !['success','ok','healthy'].includes(latest));
  const repeated = latest === 'access_blocked' && Number.isInteger(meta.consecutive_blocked) && meta.consecutive_blocked > 1
    ? `（连续 ${meta.consecutive_blocked} 轮）` : '';
  return `<p>${successLine}</p>${counts}` + (showAttempt ? `<p>最近尝试 · ${h(attempt.label)} · ${h(syncLabels[latest] || '未记录')}${repeated}</p>` : '');
}

export function raceSyncSummary(meta) {
  const counts = [];
  if (Number.isInteger(meta?.checked_horses)) counts.push(`核对 ${meta.checked_horses} 匹`);
  if (Number.isInteger(meta?.updated_horses)) counts.push(`更新 ${meta.updated_horses} 匹`);
  const detail = meta?.last_attempt_detail || (meta?.last_attempt_status === 'access_blocked'
    ? '本轮遇 netkeiba 访问限制已暂停，保留上次核对数据。'
    : meta?.last_attempt_status === 'failed' ? '本轮未完成，仍显示上次核对的赛绩。' : '');
  const local = meta?.last_attempt_event === 'local' ? '<p>本轮由维护者的 Mac 同步</p>' : '';
  return syncDates(meta, '上次成功核对', counts) + (detail ? `<p>${h(detail)}</p>` : '') + local;
}

function syncSourceList(sources) {
  const names = { media:'公开赛马媒体', keywords:'马名关键词', x_rss:'X RSS' };
  return Array.isArray(sources) && sources.length ? `<ul>${sources.map(s => {
    const label = ({'JRA results':'JRA 中央赛名单', 'NAR results':'NAR 地方赛名单',
      'netkeiba sire':'netkeiba 产驹出赛表', JRA:'JRA 重赏胜绩'})[s.name] || s.name || names[s.key] || '来源';
    const name = s.key === 'x_rss' && !/X RSS/i.test(label) ? `X RSS · ${label}` : label;
    const text = `${h(name)}<span class="sync-source-state" data-status="${h(s.status)}">${h(syncLabels[s.status] || '未记录')}</span>`;
    return `<li>${s.detail ? `<details><summary>${text}${icon('chevron-right')}</summary><p>${h(s.detail)}</p></details>` : `<div>${text}</div>`}</li>`;
  }).join('')}</ul>` : '';
}

export function newsSyncContent(meta) {
  if (!meta) return '<p>尚无近况同步记录</p>';
  const counts = [];
  if (Number.isInteger(meta.scanned_horses)) {
    const partial = Number.isInteger(meta.keyword_horses) && meta.keyword_horses < meta.scanned_horses;
    counts.push(partial ? `马名检索 ${meta.keyword_horses}/${meta.scanned_horses} 匹` : `已查 ${meta.scanned_horses} 匹`);
  }
  if (Number.isInteger(meta.pending_count)) counts.push(`待审 ${meta.pending_count} 条`);
  const note = meta.pending_count > 0 ? '<p>待审线索经核实后才会出现在动态里。</p>' : '';
  return syncDates(meta) + (counts.length ? `<p>${counts.join(' · ')}</p>` : '') + note + syncSourceList(meta.sources);
}

export async function mountSyncFootnote(host, fetchData) {
  if (!host || host.dataset.loaded) return;
  host.dataset.loaded = 'true';
  let meta, unavailable = false;
  try { meta = await fetchData('sync_meta.json'); } catch { unavailable = true; }
  const success = syncTime(meta?.last_success_at);
  const review = meta?.race_review;
  const mode = { incremental:'赛后增量', monthly:'退役马月度复核', manual:'逐马复核', targeted:'单马复核' }[review?.mode];
  const scope = mode ? [mode, Number.isInteger(review.selected) ? `选入 ${review.selected} 匹` : '', review.deferred > 0 ? `${review.deferred} 匹等待复核` : ''].filter(Boolean).join(' · ') : '';
  const groups = meta?.race_scope, previous = meta?.race_reviews?.incremental;
  const month = Number.isInteger(groups?.monthly_completed) && Number.isInteger(groups?.cold) ? `退役马月度复核 ${groups.monthly_completed}/${groups.cold} 匹` : '';
  const lastIncrement = previous?.deferred > 0 && mode && review.mode !== 'incremental' ? `最近一次赛后增量仍有 ${previous.deferred} 匹待复核` : '';
  const run = evidenceUrl({ source_url: meta?.run_url });
  const flag = {access_blocked:'暂停', failed:'失败', partial:'部分完成'}[meta?.last_attempt_status];
  const stamp = flag ? `最近核对 · ${flag}` : `赛绩核对 · ${success?.day || '查看记录'}`;
  host.innerHTML = `<button class="sync-footnote" type="button" popovertarget="syncStatus">${h(stamp)} ${icon('chevron-right')}</button>
    <section class="sync-status" id="syncStatus" popover aria-label="同步状态">
      <h2>同步状态</h2>
      <section class="sync-track"><h3>赛绩与登记</h3>${unavailable ? '<p>暂时无法读取赛绩同步记录。</p>' : raceSyncSummary(meta)}
        ${month ? `<p>${h(month)}</p>` : ''}
        ${meta?.sources?.length ? `<details class="race-sync-sources"><summary>赛绩来源与范围</summary>${scope ? `<p>${h(scope)}</p>` : ''}${lastIncrement ? `<p>${h(lastIncrement)}</p>` : ''}${syncSourceList(meta.sources)}</details>` : ''}
        ${run ? `<a class="source-link sync-run" href="${h(run.href)}" target="_blank" rel="noopener noreferrer">运行记录 ${icon('external')}</a>` : ''}
      </section>
      <section class="sync-track"><h3>近况采集</h3><div data-news-sync aria-live="polite"><p>读取中…</p></div></section>
      <a class="source-link" href="https://github.com/Dacron92mr/duramente-progeny-database" target="_blank" rel="noopener noreferrer">资料来源与项目 ${icon('external')}</a>
    </section>`;
  const button = host.querySelector('button'), popover = host.querySelector('[popover]');
  const news = popover.querySelector('[data-news-sync]');
  let loading, loaded = false;
  async function loadNews() {
    if (loaded || loading) return;
    loading = true;
    news.setAttribute('aria-busy','true');
    try {
      news.innerHTML = newsSyncContent(await fetchData('news_sync_meta.json'));
      loaded = true;
    } catch {
      news.innerHTML = '<p>暂时无法读取近况同步记录。 <button type="button" class="sync-retry">重新读取</button></p>';
      news.querySelector('button').onclick = loadNews;
    } finally { loading = false; news.setAttribute('aria-busy','false'); }
  }
  popover.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const rect = button.getBoundingClientRect();
    const above = rect.top > innerHeight - rect.bottom;
    const available = above ? rect.top : innerHeight - rect.bottom;
    popover.style.setProperty('--available-height', `${Math.max(80,available - 16)}px`);
    popover.style.left = `${Math.max(8,Math.min(rect.left, innerWidth - 332))}px`;
    popover.style.bottom = above ? `${innerHeight - rect.top + 6}px` : 'auto';
    popover.style.top = above ? 'auto' : `${rect.bottom + 6}px`;
    loadNews();
  });
}

export function latestUpdateDates(events) {
  const latest = {race:'', news:''};
  for (const item of events) {
    if (item.historical) continue;
    const key = item.type === 'race' ? 'race' : 'news';
    const day = dayOf(item);
    if (day.length === 10 && day > latest[key]) latest[key] = day;
  }
  return [latest.race && '最新赛果 ' + latest.race, latest.news && '最新近况 ' + latest.news].filter(Boolean).join(' · ');
}

export function mountUpdateHistory(host, data, loadResults) {
  const events = [...(data.events || [])].sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || String(b.recorded_at || '').localeCompare(String(a.recorded_at || '')) || String(a.id).localeCompare(String(b.id)));
  let results, pending, stream, selection = 0;
  host.innerHTML = `<header class="history-heading"><h1>马匹动态</h1>${submissionButton()}</header>
    <div class="update-tools"><library-segments class="stream-switch" role="group" aria-label="动态范围">
      <button type="button" data-stream="all" aria-pressed="true">全部</button><button type="button" data-stream="news" aria-pressed="false">新闻与近况</button><button type="button" data-stream="races" aria-pressed="false">赛果</button>
    </library-segments><button class="update-filter-button" type="button" aria-expanded="false" aria-controls="updateFilters">${icon('filter')} 筛选</button></div>
    <form id="updateFilters" class="updates-filters" hidden>
      <label hidden>年份<select name="year"><option value="">全部年份</option></select></label>
      <label>日期<input type="date" name="date"></label>
      <label>产驹<select name="horse"><option value="">全部产驹</option></select></label>
      <label hidden>关键词<input type="search" name="q" maxlength="80" placeholder="马名、报道内容或来源"></label>
      <label>类型<select name="category"><option value="">全部类型</option>${Object.entries(categories).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>
      <label class="show-history"><input type="checkbox" name="history">显示历史补录</label>
    </form>
    <p class="updates-count" role="status"><span data-update-count></span><span data-latest-dates></span></p><div data-update-list></div>
    <nav class="update-pages" aria-label="动态分页" hidden><button type="button" data-previous>较新动态</button><span></span><button type="button" data-next>较早动态</button></nav>`;
  const form = host.querySelector('form'), filter = host.querySelector('.update-filter-button');
  const pager = host.querySelector('.update-pages'), list = host.querySelector('[data-update-list]');
  const previous = pager.querySelector('[data-previous]'), next = pager.querySelector('[data-next]');
  const initial = new URLSearchParams(location.search);
  const expandFilters = () => { form.hidden = false; filter.setAttribute('aria-expanded','true'); };
  const setFilters = params => {
    const browsing = stream !== 'all';
    const records = stream === 'races' ? results : events.filter(e => !browsing || categoryOf(e) !== 'race');
    const years = [...new Set(records.map(e => dayOf(e).slice(0,4)).filter(Boolean))];
    const horses = [...new Map(records.map(e => [String(e.horse_id), e.horse_name]))].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'ja'));
    form.elements.year.replaceChildren(new Option('全部年份',''), ...years.map(y => new Option(y + ' 年', y)));
    form.elements.horse.replaceChildren(new Option('全部产驹',''), ...horses.map(([id, name]) => new Option(name, id)));
    form.classList.toggle('archive-filters', browsing);
    form.elements.q.placeholder = stream === 'races' ? '马名、赛场或赛事' : '马名、报道或来源';
    for (const key of ['date','category','history','year','q','horse']) {
      const field = form.elements[key];
      field.disabled = browsing ? ['category','history'].includes(key) : ['year','q'].includes(key);
      field.closest('label').hidden = field.disabled;
      if (key === 'history') field.checked = !browsing && ['1','on','true'].includes(params.get(key));
      else field.value = field.disabled ? '' : params.get(key) || '';
    }
    if (browsing || [...new FormData(form).values()].some(Boolean)) expandFilters();
  };
  let page = 0, pages = [];
  const renderPage = (url = new URL(location.href)) => {
    const items = pages[page] || [];
    if (page) url.searchParams.set('page', String(page + 1));
    else url.searchParams.delete('page');
    history.replaceState(null, '', url);
    list.innerHTML = items.length ? updateRows(items, { archive: stream !== 'all' }) : '<p class="feed-empty">这组条件下还没有动态。</p>';
    pager.hidden = pages.length < 2;
    previous.disabled = page === 0;
    next.disabled = page + 1 >= pages.length;
    pager.querySelector('span').textContent = `${page + 1} / ${pages.length}`;
  };
  const refresh = (requestedPage = 0) => {
    const values = Object.fromEntries(new FormData(form));
    const browsing = stream !== 'all';
    const selected = filterUpdates(stream === 'races' ? results : events, { ...values, stream });
    const url = new URL(location.href);
    for (const key of ['date','horse','category','history','stream','year','q']) {
      const value = key === 'stream' ? (stream === 'all' ? '' : stream) : key === 'history' ? (values.history ? '1' : '') : values[key];
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    host.querySelectorAll('[data-stream]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.stream === stream)));
    const active = Object.values(values).filter(Boolean).length;
    filter.innerHTML = `${icon('filter')} 筛选${active ? ' · ' + active : ''}`;
    const noun = stream === 'races' ? '条赛果记录' : '条动态';
    host.querySelector('[data-update-count]').textContent = `${selected.length.toLocaleString('zh-CN')} ${noun}`;
    host.querySelector('[data-latest-dates]').textContent = browsing
      ? `涉及 ${new Set(selected.map(e => e.horse_id)).size} 匹产驹` : latestUpdateDates(selected);
    pages = datePages(selected);
    page = Math.max(0, Math.min(requestedPage, pages.length - 1));
    renderPage(url);
  };
  filter.onclick = () => { form.hidden = !form.hidden; filter.setAttribute('aria-expanded', String(!form.hidden)); };
  form.onchange = e => { if (e.target.name !== 'q') refresh(); };
  form.elements.q.oninput = () => refresh();
  form.onsubmit = e => e.preventDefault();
  const chooseStream = async (target, params, requestedPage = 0) => {
    const token = ++selection;
    stream = target;
    host.querySelectorAll('[data-stream]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.stream === stream)));
    filter.disabled = true;
    form.hidden = true;
    filter.setAttribute('aria-expanded','false');
    pager.hidden = true;
    if (stream === 'races' && !results) {
      host.querySelector('[data-update-count]').textContent = '读取逐场赛果…';
      host.querySelector('[data-latest-dates]').textContent = '';
      list.replaceChildren();
      try {
        pending ||= loadResults().then(raceResults).catch(error => { pending = null; throw error; });
        results = await pending;
      } catch {
        if (token !== selection) return;
        host.querySelector('[data-update-count]').textContent = '暂时无法读取逐场赛果。';
        list.innerHTML = '<button type="button">重新读取</button>';
        list.querySelector('button').onclick = () => chooseStream(target, params, requestedPage);
        return;
      }
    }
    if (token !== selection) return;
    filter.disabled = false;
    setFilters(params);
    refresh(requestedPage);
  };
  host.querySelectorAll('[data-stream]').forEach(button => {
    button.onclick = () => {
      if (stream === button.dataset.stream) return;
      chooseStream(button.dataset.stream, new URLSearchParams());
    };
  });
  const move = step => {
    page += step; renderPage();
    host.querySelector('.update-tools').scrollIntoView({ block: 'start' });
    const heading = list.querySelector('h2');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  };
  previous.onclick = () => move(-1);
  next.onclick = () => move(1);
  const initialPage = Number(initial.get('page'));
  chooseStream(streamFor(initial.get('stream')), initial, Number.isSafeInteger(initialPage) && initialPage > 0 ? initialPage - 1 : 0);
}
