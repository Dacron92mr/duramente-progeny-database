import { icon } from './icons.mjs';
import { escapeHtml as h } from './format.mjs';
import { raceLabel } from './racing-ui.mjs';

const categories = { race: '赛果', news: '现况', career: '退役与繁殖', x: '推特动态' };
const legacyCategory = { race: 'race', news: 'news', career: 'career', breeding: 'career', registration: 'career', affiliation: 'news' };
const categoryOf = e => e.category || legacyCategory[e.type] || 'news';
const dayOf = e => String(e.event_date || e.event_period || '').slice(0,10);
const dateText = day => {
  if (!day) return '日期待考';
  const [year, month, date] = day.split('-');
  return year + '年' + (month ? Number(month) + '月' : '') + (date ? Number(date) + '日' : '');
};

function evidenceUrl(e) {
  try {
    const url = new URL(e.source_url);
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch { return null; }
}

function sourceLabel(e, url) {
  const host = url?.hostname || '';
  const handle = /^(?:www\.|mobile\.)?(?:x|twitter)\.com$/i.test(host) && url.pathname.match(/^\/([\w]+)\/status(?:es)?\//)?.[1];
  const credit = String(e.source_name || e.author_handle || e.handle || '');
  if (handle && !credit.toLowerCase().includes('@' + handle.toLowerCase())) return [credit, '@' + handle].filter(Boolean).join(' · ');
  if (credit) return credit;
  for (const [pattern, label] of [[/netkeiba\.com$/, 'netkeiba'], [/jbis\.or\.jp$/, 'JBIS'], [/jra\.(jp|go\.jp)$/, 'JRA'], [/keiba\.go\.jp$/, 'NAR']]) {
    if (pattern.test(host)) return label;
  }
  return host.replace(/^www\./, '');
}

export function filterUpdates(events, { date = '', horse = '', category = '', type = '', stream = 'all', history = false } = {}) {
  return events.filter(e =>
    (history || !e.historical) && (!date || dayOf(e) === date) && (!horse || String(e.horse_id) === String(horse)) &&
    (!category || categoryOf(e) === category) && (!type || e.type === type) &&
    (stream === 'all' || (stream === 'featured' && e.featured) || (stream === 'regular' && !e.featured && categoryOf(e) === 'race')));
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

export function updateRows(events) {
  let lastDay;
  return events.map(e => {
    const day = dayOf(e), category = categoryOf(e), url = evidenceUrl(e), credit = sourceLabel(e, url);
    const heading = day !== lastDay ? `<h2 class="update-day">${day ? `<time datetime="${h(day)}">${h(dateText(day))}</time>` : '日期待考'}</h2>` : '';
    lastDay = day;
    const source = url ? `<a class="update-source" data-link-purpose="source" href="${h(url.href)}" target="_blank" rel="noopener noreferrer">${category === 'x' ? '查看原帖' : '来源'} ${icon('external')}</a>` : '';
    const sourceMark = credit && (category === 'x' || category === 'news') ? `<span class="source-mark">${icon(category === 'x' ? 'social-x' : 'book')}</span>` : '';
    const publication = e.published_at && e.published_at !== day ? `${category === 'x' ? '原帖' : '来源'}发布于 ${dateText(e.published_at)}` : '';
    const recorded = !day && e.recorded_at ? `收录于 ${dateText(e.recorded_at.slice(0,10))}` : '';
    const provenance = [credit, publication, e.historical ? '新增历史资料' : '', e.status === 'announced' ? '已公布计划' : '', recorded].filter(Boolean).map(h).join(' · ');
    return `${heading}<article class="update-row" data-category="${h(category)}">
      <div class="update-row-meta"><a class="update-horse" data-link-purpose="drill" href="./?horse=${encodeURIComponent(e.horse_id)}&amp;profile=full">${h(e.horse_name || '单马档案')} ${icon('arrow-right')}</a><span class="update-type">${h(categories[category] || '现况')}</span></div>
      <p>${raceLabel(e.title)}</p>
      <footer>${sourceMark}${provenance ? `<span>${provenance}</span>` : ''}${source}</footer>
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
  const showCredit = category === 'x' || category === 'news';
  const credit = sourceLabel(e, source);
  const shortCredit = category === 'x' ? credit.match(/@[\w]+/)?.[0] || credit : credit;
  const reference = showCredit && source ? `<a class="sidebar-source" href="${h(source.href)}" title="${h(credit)}" aria-label="${h(credit)} · 查看原帖" target="_blank" rel="noopener noreferrer">${h(shortCredit)} ${icon('external')}</a>` : h(categories[category] || '现况');
  return `<li>
    <a class="sidebar-story" data-link-purpose="drill" href="./?horse=${encodeURIComponent(e.horse_id)}&amp;profile=full"><span>${h(e.horse_name)}</span><small>${h(e.title)}</small></a>
    <div class="sidebar-credit"><time datetime="${h(day)}">${h(day.slice(5))}</time>${reference}</div>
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

const japanClock = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function syncTime(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { day: value, label: dateText(value) };
  const instant = new Date(String(value).replace(/(\.\d{3})\d+/, '$1'));
  if (Number.isNaN(instant.getTime())) return null;
  const parts = Object.fromEntries(japanClock.formatToParts(instant).map(p => [p.type, p.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  return { day, label: `${dateText(day)} ${parts.hour}:${parts.minute} JST` };
}

export async function mountSyncFootnote(host, fetchData) {
  if (!host || host.dataset.loaded) return;
  host.dataset.loaded = 'true';
  let meta, unavailable = false;
  try { meta = await fetchData('sync_meta.json'); } catch { unavailable = true; }
  const success = syncTime(meta?.last_success_at);
  const counts = [];
  if (Number.isInteger(meta?.checked_horses)) counts.push(`核对 ${meta.checked_horses} 匹`);
  if (Number.isInteger(meta?.updated_horses)) counts.push(`更新 ${meta.updated_horses} 匹`);
  const labels = { ok: '正常', success: '正常', healthy: '正常', failed: '失败', error: '失败', partial: '部分完成', skipped: '跳过', unchanged: '无变化', unavailable: '不可用', unknown: '未记录', published: '已发布' };
  const attempt = syncTime(meta?.last_attempt_at);
  const run = evidenceUrl({ source_url: meta?.run_url });
  host.innerHTML = `<button class="sync-footnote" type="button" popovertarget="syncStatus">数据同步 · ${h(success?.day || '查看记录')} ${icon('chevron-right')}</button>
    <section class="sync-status" id="syncStatus" popover aria-label="同步状态">
      <h2>同步状态</h2><p>${success ? `最近成功 · ${h(success.label)}` : unavailable ? '暂时无法载入同步记录。' : '尚未记录成功同步时间。'}</p>
      ${counts.length ? `<p>${counts.join(' · ')}</p>` : ''}
      ${attempt && meta.last_attempt_status !== 'success' && meta.last_attempt_status !== 'ok' ? `<p>最近尝试 · ${h(attempt.label)} · ${h(labels[meta.last_attempt_status] || meta.last_attempt_status || '未记录')}</p>` : ''}
      ${meta?.sources?.length ? `<ul>${meta.sources.map(s => `<li><strong>${h(s.name)}</strong><span>${h(labels[s.status] || s.status || '未记录')}</span>${s.detail ? `<small>${h(s.detail)}</small>` : ''}</li>`).join('')}</ul>` : ''}
      ${run ? `<a class="source-link sync-run" href="${h(run.href)}" target="_blank" rel="noopener noreferrer">查看运行记录 ${icon('external')}</a>` : ''}
      <a class="source-link" href="https://github.com/Dacron92mr/duramente-progeny-database" target="_blank" rel="noopener noreferrer">资料来源与项目 ${icon('external')}</a>
    </section>`;
  const button = host.querySelector('button'), popover = host.querySelector('[popover]');
  popover.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const rect = button.getBoundingClientRect();
    popover.style.left = `${Math.min(rect.left, Math.max(8, innerWidth - 288))}px`;
    popover.style.bottom = `${Math.max(12, innerHeight - rect.top + 6)}px`;
  });
}

export function mountUpdateHistory(host, data) {
  const events = [...(data.events || [])].sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || String(b.recorded_at || '').localeCompare(String(a.recorded_at || '')) || String(a.id).localeCompare(String(b.id)));
  const horses = [...new Map(events.map(e => [String(e.horse_id), e.horse_name]))].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'ja'));
  host.innerHTML = `<h1>马匹动态</h1>
    <div class="update-tools"><div class="stream-switch" role="group" aria-label="动态范围">
      <button type="button" data-stream="all" aria-pressed="true">全部</button><button type="button" data-stream="featured" aria-pressed="false">精选</button><button type="button" data-stream="regular" aria-pressed="false">常规赛果</button>
    </div><button class="update-filter-button" type="button" aria-expanded="false" aria-controls="updateFilters">${icon('filter')} 筛选</button></div>
    <form id="updateFilters" class="updates-filters" hidden>
      <label>日期<input type="date" name="date"></label>
      <label>产驹<select name="horse"><option value="">全部产驹</option>${horses.map(([id, name]) => `<option value="${h(id)}">${h(name)}</option>`).join('')}</select></label>
      <label>类型<select name="category"><option value="">全部类型</option>${Object.entries(categories).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>
      <label class="show-history"><input type="checkbox" name="history">显示历史补录</label>
    </form>
    <p class="updates-count" data-update-count role="status"></p><div data-update-list></div>
    <nav class="update-pages" aria-label="动态分页" hidden><button type="button" data-previous>较新动态</button><span></span><button type="button" data-next>较早动态</button></nav>`;
  const form = host.querySelector('form'), filter = host.querySelector('.update-filter-button');
  const pager = host.querySelector('.update-pages'), list = host.querySelector('[data-update-list]');
  const previous = pager.querySelector('[data-previous]'), next = pager.querySelector('[data-next]');
  const initial = new URLSearchParams(location.search);
  for (const key of ['date', 'horse', 'category']) {
    const input = form.elements.namedItem(key);
    if (initial.has(key)) input.value = initial.get(key);
  }
  form.elements.history.checked = ['1', 'on', 'true'].includes(initial.get('history'));
  if (form.elements.history.checked || ['horse', 'date', 'category'].some(key => form.elements[key].value)) {
    form.hidden = false;
    filter.setAttribute('aria-expanded','true');
  }
  let stream = ['featured', 'regular'].includes(initial.get('stream')) ? initial.get('stream') : 'all';
  let page = 0, pages = [];
  const renderPage = (url = new URL(location.href)) => {
    const items = pages[page] || [];
    if (page) url.searchParams.set('page', String(page + 1));
    else url.searchParams.delete('page');
    history.replaceState(null, '', url);
    list.innerHTML = items.length ? updateRows(items) : '<p class="feed-empty">这组条件下还没有动态。</p>';
    pager.hidden = pages.length < 2;
    previous.disabled = page === 0;
    next.disabled = page + 1 >= pages.length;
    pager.querySelector('span').textContent = `${page + 1} / ${pages.length}`;
  };
  const refresh = (requestedPage = 0) => {
    const values = Object.fromEntries(new FormData(form));
    const selected = filterUpdates(events, { ...values, stream });
    const url = new URL(location.href);
    for (const key of ['date','horse','category','history','stream']) {
      const value = key === 'stream' ? (stream === 'all' ? '' : stream) : key === 'history' ? (values.history ? '1' : '') : values[key];
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    host.querySelectorAll('[data-stream]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.stream === stream)));
    const active = Object.values(values).filter(Boolean).length;
    filter.innerHTML = `${icon('filter')} 筛选${active ? ' · ' + active : ''}`;
    host.querySelector('[data-update-count]').textContent = `${selected.length.toLocaleString('zh-CN')} 条动态`;
    pages = datePages(selected);
    page = Math.max(0, Math.min(requestedPage, pages.length - 1));
    renderPage(url);
  };
  filter.onclick = () => { form.hidden = !form.hidden; filter.setAttribute('aria-expanded', String(!form.hidden)); };
  form.onchange = () => refresh();
  form.onsubmit = e => e.preventDefault();
  host.querySelectorAll('[data-stream]').forEach(button => {
    button.onclick = () => {
      stream = button.dataset.stream;
      refresh();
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
  refresh(Number.isSafeInteger(initialPage) && initialPage > 0 ? initialPage - 1 : 0);
}
