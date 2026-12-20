import { escapeHtml as html, prize } from './format.mjs';
import { normalizeSearch } from './filtering.mjs';
import { icon } from './icons.mjs';
import { gradePill, majorWinLabel } from './racing-ui.mjs';
import { choiceField } from './segmented-control.mjs';

const SCOPES = [['all', '全部'], ['japan', '日本名牝系'], ['overseas', '海外名门'], ['shared', '跨支共祖暗线']];
const REGIONS = ['德国', '英国与爱尔兰', '法国', '北美', '南美', '澳新'];
const PAGE_SIZE = 12;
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
  const families = data.families.map(line => {
    const members = line.members.map(m => {
      const horse = byId.get(m.foalId);
      const name = label(horse, data.hkCharacters);
      const search = searchable([name, horse.name, horse.name_en, horse.hkjc_name_zh, horse.search_aliases]);
      const branch = line.branches.find(b => b.foalIds.includes(m.foalId));
      return { ...m, horse, name, search, branch };
    }).sort(rankHorses);
    const representatives = line.representatives.map(r => {
      const h = byId.get(r.foalId);
      return h ? { ...r, name: h.name, nameZh: label(h, data.hkCharacters), grade: h.major_win_grade, performance: h.major_win } : r;
    });
    const search = searchable([line.id, line.id.replaceAll('-', ' '), line.nameZh, line.original, line.familyNumber, line.region, line.intro, ...line.aliases,
      ...line.branches.flatMap(b => [b.id,b.name,b.nameZh]), ...representatives.flatMap(r => [r.name,r.nameZh]),
      ...members.flatMap(m => [m.search, ...m.damPath])]);
    const entry = {...line, members, representatives, search};
    for (const member of members) byFoal.set(member.foalId, { line: entry, member });
    return entry;
  }).sort((a,b) => grade(b.members[0].horse) - grade(a.members[0].horse)
    || b.members.length - a.members.length || income(b.members[0].horse) - income(a.members[0].horse));
  const byFamily = new Map(families.map(line => [line.id, line]));
  const features = data.features.map(topic => {
    const branches = topic.branches.map(b => ({
      line: byFamily.get(b.familyId), relation: b.relation, members: b.foalIds.map(id => byFoal.get(id).member),
    }));
    return {...topic, branches, search: searchable([topic.name, topic.title, topic.intro, ...branches.map(b => b.line.search)])};
  });
  return { families, byFamily, byFoal, features };
}

export function matchingLines(index, scope, region = '', query = '') {
  const term = normalizeSearch(query);
  const list = scope === 'shared' ? index.features : index.families;
  return list.filter(line => {
    if (scope === 'japan' && !line.japan) return false;
    if (scope === 'overseas' && (!line.region || (region && line.region !== region))) return false;
    return line.search.includes(term);
  });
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
  return `${branch ? `<span class="mare-branch">${html(branch.name)} 支 · ${html(branch.nameZh)}</span>` : ''}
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

function familyCard(line, term, focus) {
  const relevant = m => m.search.includes(term);
  const members = term ? [...line.members].sort((a,b) => Number(relevant(b))-Number(relevant(a))) : line.members;
  const names = line.representatives.filter(r => !r.foalId).sort((a,b) =>
    Number(searchable([b.name,b.nameZh]).includes(term)) - Number(searchable([a.name,a.nameZh]).includes(term)));
  const badges = [line.japan && '日本经典', line.region && ('海外名门 · ' + line.region)].filter(Boolean);
  const n = members.length;
  return `<article class="mare-card" data-family-id="${html(line.id)}" tabindex="-1">
    <div class="mare-meta"><strong>${html(line.familyNumber)}</strong>${badges.map(t => `<span>${html(t)}</span>`).join('')}<small>${n} 匹</small></div>
    <h4>${html(line.nameZh)}</h4><div class="mare-original">${html(line.original)}</div>
    <p>${html(line.intro)}</p>
    <ul class="mare-notables" aria-label="代表名马">${names.slice(0,3).map(r =>
      `<li title="${html([r.name,r.performance].filter(Boolean).join(' · '))}">${r.grade ? gradePill(r.grade) : ''}${html(r.nameZh || r.name)}</li>`).join('')}</ul>
    ${line.branches.map(b => `<span class="mare-branch">重点分支 · ${html(b.name)} · ${b.foalIds.length} 匹</span>`).join('')}
    <div class="mare-foals"><span>大鸣大放产驹</span>${members.slice(0,3).map(foalButton).join('')}</div>
    <details class="mare-paths"${focus ? ' open' : ''}><summary>${n > 3 ? `全部 ${n} 匹产驹与` : ''}母系上溯链 ${icon('chevron-down')}</summary>
      ${members.map(memberRecord).join('')}</details>
  </article>`;
}

function branchTrail(topic, members) {
  if (topic.id !== 'baldwina') return '';
  const path = members[0].damPath.slice().reverse();
  return `<ol class="mare-descent" aria-label="从根母到母马">${path.map((name,i) =>
    `<li>${html(name)} <small>${i === path.length-1 ? '母马' : i === 0 ? '根母' : '外祖母'}</small></li>`).join('')}</ol>`;
}

function featureCard(topic) {
  const count = topic.branches.reduce((sum,b) => sum+b.members.length,0);
  return `<article class="mare-card mare-feature" data-ancestor="${html(topic.id)}">
    <div class="mare-meta"><strong>${topic.branches.length} 条母系</strong><small>${count} 匹</small></div>
    <h4>${html(topic.name)}</h4><div class="mare-original">${html(topic.title)}</div><p>${html(topic.intro)}</p>
    <div class="mare-branches">${topic.branches.map(({line,members,relation}) => `
      <div><button type="button" class="mare-jump" data-jump-line="${html(line.id)}">${html(line.original)} ${icon('chevron-right')}</button>
        ${relation ? `<span class="mare-relation">${html(relation)}</span>` : ''}
        ${branchTrail(topic,members)}
        <div>${members.map(m => {
          const cross = m.crosses.find(c => c.name === topic.ancestor);
          return `<div>${foalButton(m)}${cross ? `<small>${html(cross.label)}</small>` : ''}</div>`;
        }).join('')}</div></div>`).join('')}</div>
  </article>`;
}

export function profileLine({line, member}) {
  return `<details class="mare-membership"><summary><span>名牝系归属</span><b>${html(line.nameZh)}</b>${icon('chevron-down')}</summary>
    ${maternalChain(member)}
    <a data-link-purpose="drill" href="?view=pedigree&amp;pedigree=family&amp;mare=${encodeURIComponent(line.id)}">查看这个家族的 ${line.members.length} 匹产驹 ${icon('arrow-right')}</a>
  </details>`;
}

function gallery(host, index, { openHorse, onRoute }) {
  host.innerHTML = `<header class="mare-heading"><div><h3 id="mareTitle">著名名牝系</h3>
    <span data-mare-count role="status"></span></div>
    <label>${icon('search')}<input type="search" placeholder="搜牝系、名马或花名" aria-label="搜索名牝系、代表马或产驹花名"></label></header>
    <div class="mare-filters">
      ${choiceField('mareScope','名牝系视角',SCOPES)}
      <div class="mare-regions" hidden>${choiceField('mareRegion','母系源流',[['any','全部地区'], ...REGIONS.map(r => [r,r])])}</div>
    </div>
    <div class="mare-focus" hidden></div>
    <div class="mare-grid"></div>
    <button class="mare-all" type="button" aria-expanded="false" hidden></button>`;
  const scope = host.querySelector('#mareScope');
  const region = host.querySelector('#mareRegion');
  const search = host.querySelector('input');
  const focus = host.querySelector('.mare-focus');
  const grid = host.querySelector('.mare-grid');
  const more = host.querySelector('.mare-all');
  const count = host.querySelector('[data-mare-count]');
  let selected = '', expanded = false;
  const route = () => selected || (scope.value === 'all' ? '' : scope.value);
  function draw() {
    const term = normalizeSearch(search.value);
    const shared = scope.value === 'shared';
    region.parentElement.hidden = scope.value !== 'overseas';
    const results = selected ? [index.byFamily.get(selected)]
      : matchingLines(index, scope.value, region.value === 'any' ? '' : region.value, term);
    count.textContent = shared ? results.length + ' 个共祖专题'
      : results.length + ' 支 · ' + results.reduce((n, f) => n + f.members.length, 0) + ' 匹产驹';
    focus.hidden = !selected;
    if (selected) focus.innerHTML = `<button type="button">${icon('arrow-left')} 返回全部名牝系</button>`;
    grid.classList.toggle('mare-topics', shared);
    grid.classList.toggle('mare-single', Boolean(selected));
    grid.innerHTML = results.length
      ? results.slice(0, expanded ? results.length : PAGE_SIZE).map(item =>
        shared ? featureCard(item) : familyCard(item, term, !!selected)).join('')
      : '<p class="mare-empty">没有找到匹配的家族。<button type="button" data-clear-lines>清除筛选</button></p>';
    more.hidden = results.length <= PAGE_SIZE;
    more.setAttribute('aria-expanded',String(expanded));
    more.innerHTML = (expanded ? '收起' : '展开全部名牝系 · ' + results.length + ' 支') + icon('chevron-down');
  }
  function setRoute(value, scroll = false) {
    selected = index.byFamily.has(value) ? value : '';
    scope.value = SCOPES.some(([id]) => id === value) ? value : 'all';
    region.value = 'any';
    search.value = '';
    expanded = false;
    draw();
    if (scroll) {
      host.focus({preventScroll:true});
      host.scrollIntoView({block:'start'});
    }
  }
  function change() {
    expanded = false;
    selected = '';
    draw();
    onRoute(route(), 'replace');
  }
  scope.onchange = () => { region.value = 'any'; change(); };
  region.onchange = change;
  search.oninput = change;
  focus.onclick = () => { setRoute('',true); onRoute('', 'push'); };
  more.onclick = () => {
    expanded = !expanded;
    draw();
    if (!expanded) host.scrollIntoView({block:'start'});
    else grid.children[PAGE_SIZE]?.focus({preventScroll:true});
  };
  grid.onclick = e => {
    const horse = e.target.closest('[data-mare-horse]');
    const jump = e.target.closest('[data-jump-line]');
    if (horse) openHorse(horse.dataset.mareHorse, {trigger:horse});
    if (jump) {
      setRoute(jump.dataset.jumpLine, true);
      onRoute(route(), 'push');
    }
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
    if (!match || match.member.horse.dam !== horse.dam) return;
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
