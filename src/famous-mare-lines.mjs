import { escapeHtml as html, prize } from './format.mjs';
import { normalizeSearch } from './filtering.mjs';
import { icon } from './icons.mjs';
import { gradePill, majorWinLabel } from './racing-ui.mjs';
import { choiceField } from './segmented-control.mjs';

const SCOPES = [['all', '全部'], ['overseas', '国际大系'], ['japan', '日本名门']];
const dataPath = 'famous_mare_lines.json';
const income = h => h.earnings_netkeiba ?? h.earnings_jbis ?? 0;
const grade = h => ({G1: 3, G2: 2, G3: 1})[h.achievement_class] || 0;
const rankHorses = (a, b) => grade(b.horse) - grade(a.horse) || income(b.horse) - income(a.horse);
const searchable = values => normalizeSearch(values.filter(Boolean).join(' '));
const label = (h, chars) => [...(h.hkjc_name_zh || '')].map(c => chars[c] || c).join('') || h.name;

// Resolve all volatile catalogue fields at render time, including foals cited by another branch.
export function mareIndex(data, horses) {
  const byId = new Map(horses.map(h => [h.id, h]));
  const byFoal = new Map();
  const byBranch = new Map();
  const families = data.families.map(line => {
    // Older deep links used the individual imports as the gallery key.
    for (const branch of line.branches) {
      byBranch.set(branch.id, line.id);
      if (branch.id === 'southern-stars') byBranch.set('stacelita', line.id);
    }
    const members = line.members.map(m => {
      const horse = byId.get(m.foalId);
      const name = label(horse, data.hkCharacters);
      const branch = line.branches.find(b => b.foalIds.includes(m.foalId));
      const search = searchable([name, horse.name, horse.name_en, horse.hkjc_name_zh, horse.search_aliases,
        branch?.id, branch?.name, branch?.note, ...m.damPath]);
      return { ...m, horse, name, search, branch };
    }).sort(rankHorses);
    const representatives = line.representatives.map(r => {
      const h = byId.get(r.foalId);
      return h ? { ...r, name: h.name, nameZh: label(h, data.hkCharacters), grade: h.major_win_grade, performance: h.major_win } : r;
    });
    const search = searchable([line.id, line.id.replaceAll('-', ' '), line.nameZh, line.original, line.familyNumber, line.intro, ...line.aliases,
      ...representatives.flatMap(r => [r.name,r.nameZh]),
      ...members.map(m => m.search)]);
    const entry = {...line, members, representatives, search};
    for (const member of members) byFoal.set(member.foalId, { line: entry, member });
    return entry;
  });
  const byFamily = new Map(families.map(line => [line.id, line]));
  return { families, byFamily, byFoal, byBranch };
}

export function matchingLines(index, scope, query = '') {
  const term = normalizeSearch(query);
  return index.families.filter(line =>
    (scope === 'all' || scope === (line.japan ? 'japan' : 'overseas')) && line.search.includes(term));
}

function foalButton(member) {
  const {horse, name} = member;
  return `<button type="button" class="horse-link" data-mare-horse="${horse.id}" data-link-purpose="drill"
    title="${html(horse.name)} · ${html(prize(horse))}">${html(name)} ${icon('arrow-right')}</button>`;
}

function maternalChain({horse, damPath}) {
  const names = [horse.name, ...damPath];
  const path = names.map((name,i) => `<li${name === '…' ? ' aria-label="中间母系未完全记录"' : ''}>${i ? icon('chevron-right') : ''}${html(name)}</li>`).join('');
  return `<ol lang="ja" class="mare-path" aria-label="母系上溯链">${path}</ol>`;
}

export function maternalPath(member) {
  const {branch, crosses} = member;
  return `${branch?.id === 'shiraoki' ? `<span class="mare-branch">${html(branch.name)}支 · ${html(branch.note)}</span>` : ''}
    ${maternalChain(member)}
    ${crosses.length ? `<div class="mare-crosses">${crosses.map(c =>
      `<span>${html(c.name)} <b>${html(c.label)}</b></span>`).join('')}</div>` : ''}`;
}

function memberRecord(member) {
  const {horse} = member;
  return `<div class="mare-record"><div>${foalButton(member)}<small>${html(prize(horse))}</small></div>
    ${horse.major_win ? `<div class="mare-win">${majorWinLabel(horse.major_win,horse,{leadingGrade:true})}</div>` : ''}
    ${maternalPath(member)}</div>`;
}

function familyRecords(line, members) {
  if (line.japan) return members.map(memberRecord).join('');
  return line.branches.map(branch => `
    <section class="mare-import" data-branch-id="${html(branch.id)}">
      <h5>${html(branch.name)} <small>${branch.foalIds.length} 匹</small></h5>
      <p>${html(branch.note)}</p>
      ${members.filter(m => m.branch === branch).map(memberRecord).join('')}
    </section>`).join('');
}

function familyCard(line, term, focus) {
  const prioritize = (list, text) => term ? [...list].sort((a,b) =>
    Number(text(b).includes(term)) - Number(text(a).includes(term))) : list;
  const members = prioritize(line.members, m => m.search);
  const names = prioritize(line.representatives.filter(r => !r.foalId), r => searchable([r.name,r.nameZh]));
  const n = members.length;
  const branchInfo = line.japan
    ? line.branches.map(b => `重点分支 · ${b.name}系 ${b.foalIds.length} 匹`).join('')
    : `${line.branches.length} 条进口分支`;
  return `<article class="mare-card" data-family-id="${html(line.id)}" tabindex="-1">
    <div class="mare-meta"><strong>${line.japan ? '日本名门' : '国际大系'}</strong>${branchInfo ? `<small>${html(branchInfo)}</small>` : ''}</div>
    <h4>${html(line.nameZh)}</h4>
    <div class="mare-original"><span>${html(line.original)}</span><span> · ${html(line.familyNumber)} · ${n} 匹</span></div>
    <p>${html(line.intro)}</p>
    <ul class="mare-notables" aria-label="代表名马">${names.slice(0, line.japan ? 3 : 4).map(r =>
      `<li title="${html([r.name,r.relation,r.performance].join(' · '))}">${gradePill(r.grade)}${html(r.nameZh || r.name)}</li>`).join('')}</ul>
    <div class="mare-foals"><span>大鸣大放产驹</span>${members.slice(0,3).map(foalButton).join('')}</div>
    <details class="mare-paths"${focus ? ' open' : ''}><summary>${n > 3 ? `全部 ${n} 匹产驹与` : ''}母系上溯链 ${icon('chevron-down')}</summary>
      <div class="mare-records">${familyRecords(line, members)}</div></details>
  </article>`;
}

export function profileLine({line, member}) {
  return `<details class="mare-membership"><summary><span>名牝系归属</span><b>${html(line.nameZh)}</b>${icon('chevron-down')}</summary>
    ${maternalChain(member)}
    <a data-link-purpose="drill" href="?view=pedigree&amp;pedigree=family&amp;mare=${encodeURIComponent(line.id)}">查看这个家族的 ${line.members.length} 匹产驹 ${icon('arrow-right')}</a>
  </details>`;
}

function gallery(host, index, { openHorse, onRoute }) {
  host.innerHTML = `<header class="mare-heading"><h3 id="mareTitle">著名名牝系</h3>
    <span data-mare-count role="status"></span></header>
    <div class="mare-filters">
      ${choiceField('mareScope','名牝系视角',SCOPES)}
      <label>${icon('search')}<input type="search" placeholder="搜牝系、名马或花名" aria-label="搜索名牝系、代表马或产驹花名"></label>
    </div>
    <div class="mare-focus" hidden><button type="button">${icon('arrow-left')} 返回全部名牝系</button></div>
    <div class="mare-grid"></div>`;
  const scope = host.querySelector('#mareScope');
  const search = host.querySelector('input');
  const focus = host.querySelector('.mare-focus');
  const grid = host.querySelector('.mare-grid');
  const count = host.querySelector('[data-mare-count]');
  let selected = '';
  const route = () => selected || (scope.value === 'all' ? '' : scope.value);
  function draw() {
    const term = normalizeSearch(search.value);
    const results = selected ? [index.byFamily.get(selected)] : matchingLines(index, scope.value, term);
    count.textContent = results.length + ' 支 · ' + results.reduce((n, f) => n + f.members.length, 0) + ' 匹产驹';
    focus.hidden = !selected;
    grid.innerHTML = results.length
      ? results.map(line => familyCard(line, term, !!selected)).join('')
      : '<p class="mare-empty">没有找到匹配的家族。<button type="button" data-clear-lines>清除筛选</button></p>';
  }
  function setRoute(value, scroll = false) {
    selected = index.byFamily.has(value) ? value : index.byBranch.get(value) || '';
    scope.value = SCOPES.some(([id]) => id === value) ? value : 'all';
    search.value = '';
    draw();
    if (scroll) {
      host.focus({preventScroll:true});
      host.scrollIntoView({block:'start'});
    }
  }
  function change() {
    selected = '';
    draw();
    onRoute(route(), 'replace');
  }
  scope.onchange = search.oninput = change;
  focus.onclick = () => { setRoute('',true); onRoute('', 'push'); };
  grid.onclick = e => {
    const summary = e.target.closest('summary');
    if (summary && host.clientWidth >= 660) {
      // Opening a pair in a single column can move the second card below the fold.
      const card = summary.closest('.mare-card');
      requestAnimationFrame(() => {
        if (card.isConnected && summary.parentElement.open) card.scrollIntoView({block:'start'});
      });
    }
    const horse = e.target.closest('[data-mare-horse]');
    if (horse) openHorse(horse.dataset.mareHorse, {trigger:horse});
    if (e.target.closest('[data-clear-lines]')) {
      setRoute('');
      onRoute('', 'replace');
      search.focus();
    }
  };
  return { setRoute, route };
}

// One cached join for both surfaces. A missing optional catalogue never blocks a profile.
export function createMareLines({fetchStaticData, getStaticHorses, openHorse, onRoute}) {
  let pending, view;
  function load() {
    pending ||= Promise.all([fetchStaticData(dataPath), getStaticHorses()])
      .then(([data, horses]) => mareIndex(data, horses))
      .catch(error => { pending = null; throw error; });
    return pending;
  }
  async function mount(host, value = '') {
    if (!view) {
      host.innerHTML = '<p class="analysis-loading" role="status">正在展开名牝系…</p>';
      let index;
      try { index = await load(); }
      catch {
        host.innerHTML = '<button type="button">重新读取名牝系</button>';
        host.querySelector('button').onclick = () => mount(host, value);
        return;
      }
      if (!host.isConnected || host.closest('[hidden]')) return;
      view ||= gallery(host, index, {openHorse, onRoute});
    } else if (value === view.route() && (!value || SCOPES.some(([id]) => id === value))) return;
    view.setRoute(value, !!value && !SCOPES.some(([id]) => id === value));
  }
  async function attach(host, horse) {
    if (!host) return;
    let data;
    try { data = await load(); } catch { return; }
    if (!host.isConnected) return;
    const match = data.byFoal.get(Number(horse.id));
    if (!match || match.member.horse.dam !== horse.dam) return host.remove();
    host.innerHTML = profileLine(match);
    host.hidden = false;
    host.querySelector('a').onclick = e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      onRoute(match.line.id, 'profile');
    };
  }
  return {mount, attach};
}
