import { raceName, referenceLink } from './race-references.mjs';
import { icon } from './icons.mjs';
import { escapeHtml as h, money } from './format.mjs';
import { finishBadge, raceLabel } from './racing-ui.mjs';

const jra = /札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉/;
const nar = /門別|帯広|盛岡|水沢|浦和|船橋|大井|川崎|金沢|笠松|名古屋|園田|姫路|高知|佐賀|荒尾|福山/;
const gradedCode = /^(?:(?:G|J[.]?G|JPN)\s*(?:III|II|I|[123])|重賞)$/i;
const recentLimit = 10;
const exists = value => value !== null && value !== undefined && value !== '';
const venue = r => String(r.meeting || '').match(jra)?.[0] || r.meeting;
const yearOf = r => String(r.race_date || '').match(/^\d{4}(?=[./-])/)?.[0] || '未知年份';

export function raceJurisdiction(r) {
  if (r.source === 'breednet') return '海外';
  if (jra.test(r.meeting)) return 'JRA';
  if (nar.test(r.meeting)) return 'NAR';
  return r.meeting ? '海外' : '体系未详';
}

export function isGradedRace(race) {
  const title = String(race.race_name || '').normalize('NFKC');
  const tags = [...title.matchAll(/\(([^()]+)\)/g)].map(match => match[1]);
  const declared = String(race.race_class || race.data?.class || '').normalize('NFKC');
  return [...tags, declared].some(tag => gradedCode.test(tag.trim())) || /^(?:Grade|Group)\s*[123]$/i.test(declared);
}

function sortKey(r) {
  const match = String(r.race_date || '').match(/^(\d{4})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})/);
  return match ? match[1] + match[2].padStart(2,'0') + match[3].padStart(2,'0') : '';
}

export function raceSelection(races, options = {}) {
  const scope = options.group?.records || races;
  const filtered = scope.filter(r =>
    (!options.year || yearOf(r) === options.year) &&
    (!options.graded || isGradedRace(r)) &&
    (!options.wins || r.finish === 1)
  ).sort((a,b) => sortKey(b).localeCompare(sortKey(a)) || (b.race_no || 0) - (a.race_no || 0));
  return {total: filtered.length, rows: options.all ? filtered : filtered.slice(0,recentLimit)};
}

function details(r, helpers) {
  const distance = helpers.raceDistanceText(r.distance, r);
  const prize = r.source === 'breednet' || r.data?.currency ? helpers.overseasPrize(r) : money(r.prize);
  const groups = [
    ['出赛资料', [
      ['赛马场', r.meeting], ['场次', r.race_no], ['体系', raceJurisdiction(r)], ['骑师', r.jockey],
      ['参赛马', exists(r.field_size) ? r.field_size + ' 匹' : null], ['马号', r.horse_number], ['枠番', r.bracket],
      ['负磅', exists(r.carried_weight) ? r.carried_weight + ' kg' : null], ['马体重', r.body_weight],
      ['场地／距离', distance], ['场地状况', r.track_condition], ['天气', r.weather], ['级别', r.data?.class || r.race_class]
    ]],
    ['比赛过程', [
      ['用时', r.time], ['胜负距离', r.margin], ['上3F', r.last_3f], ['通过顺序', r.corners], ['步速', r.pace],
      ['人气', r.popularity], ['赔率／SP', r.data?.sp || r.data?.odds_text || r.odds],
      ['奖金', prize], ['头马／次名', r.winner_or_runner_up], ['名次说明', r.finish_note]
    ]]
  ];
  const lines = groups.map(([heading, fields]) => {
    const facts = fields.filter(([, value]) => exists(value) && value !== '—');
    return facts.length ? `<div class="race-facts"><h5>${heading}</h5><dl>${facts.map(([label,value]) =>
      `<div><dt>${h(label)}</dt><dd>${h(value)}</dd></div>`).join('')}</dl></div>` : '';
  });
  const source = /^https?:\/\//i.test(r.race_url || '') ? `<a class="race-evidence" data-link-purpose="source" href="${h(r.race_url)}" target="_blank" rel="noopener noreferrer">原始赛果${r.source ? ' · ' + h(r.source === 'breednet' ? 'Breednet' : r.source) : ''} ${icon('external')}</a>` : '';
  return `<div class="race-reveal"><div class="race-clip"><div class="race-detail-inner">${lines.join('')}${source}${referenceLink(r,'race-evidence')}</div></div></div>`;
}

function raceRow(r, position, helpers) {
  const distance = helpers.raceDistanceText(r.distance, r);
  const finish = r.finish ? finishBadge(r.finish) : h(r.finish_note || '—');
  const location = [venue(r), raceJurisdiction(r)].filter(Boolean).join(' · ');
  return `<tr data-race-row="${position}">
    <td class="race-day"><time>${h(r.race_date || '—')}</time></td>
    <td class="race-title-cell"><button type="button" class="race-open" aria-expanded="false" aria-label="${h([r.race_date,raceName(r),'赛果详情'].filter(Boolean).join(' '))}">${raceLabel(raceName(r))}</button>
      <small class="race-location"><span class="race-narrow-date">${h(r.race_date || '—')} · </span>${h(location)}</small></td>
    <td class="race-place">${finish}</td><td class="race-distance">${h(distance || '—')}</td>
    <td class="race-rider">${h(r.jockey || '—')}</td><td class="race-action">${icon('chevron-down')}<template>${details(r,helpers)}</template></td>
  </tr>`;
}

export function renderRaceHistory(races, helpers, options = {}) {
  if (!races.length) return '';
  const {total, rows} = raceSelection(races, options);
  const years = [...new Set(races.map(yearOf))].sort((a,b) => b.localeCompare(a, 'en'));
  const filtered = Boolean(options.year || options.group || options.graded || options.wins);
  const toggle = (key, text) => `<button type="button" class="race-pill" data-race-toggle="${key}" aria-pressed="${Boolean(options[key])}">${text}</button>`;
  const controls = `<div class="race-controls">
    <div class="race-filters" role="group" aria-label="筛选出赛记录">
      <label><span class="sr-only">出赛年份</span><select data-race-year aria-label="出赛年份"><option value="">所有年份</option>${years.map(y=>`<option value="${h(y)}"${options.year===y?' selected':''}>${h(y)}</option>`).join('')}</select></label>
      ${toggle('graded','重赏')}${toggle('wins','胜场')}
      ${options.group ? `<span class="race-scope">${h(options.group.key)}</span>` : ''}
      ${filtered ? '<button type="button" class="race-reset">清除筛选</button>' : ''}
    </div><span class="race-count" data-race-count role="status">${rows.length < total ? `最近 ${rows.length} / ${total} 场` : `共 ${total} 场`}</span></div>`;
  const content = rows.length ? `<table class="race-table"><caption class="sr-only">逐场赛果，按比赛日期从近到远排列</caption>
    <thead><tr><th class="race-day" scope="col">日期</th><th scope="col">赛事</th><th class="race-place" scope="col">名次</th><th class="race-distance" scope="col">场地／距离</th><th class="race-rider" scope="col">骑师</th><th class="race-action" scope="col"><span class="sr-only">展开赛果</span></th></tr></thead>
    <tbody>${rows.map((r,index)=>raceRow(r,index,helpers)).join('')}</tbody></table>` : '<p class="race-empty">没有符合这些条件的赛果。</p>';
  const more = total > recentLimit ? `<button type="button" class="race-show-all" data-race-window aria-expanded="${Boolean(options.all)}">${options.all ? '只看最近 10 场' : `查看全部 ${total} 场`} ${icon('chevron-down')}</button>` : '';
  return controls + content + more;
}

function toggleRow(root, row) {
  const button = row.querySelector('.race-open');
  const wasExpanded = button.getAttribute('aria-expanded') === 'true';
  root.querySelector('.race-detail-row')?.remove();
  const open = root.querySelector('.race-open[aria-expanded="true"]');
  if (open) {
    open.setAttribute('aria-expanded','false');
    open.removeAttribute('aria-controls');
    open.closest('tr').classList.remove('is-expanded');
  }
  if (wasExpanded) return;
  const expanded = document.createElement('tr');
  expanded.className = 'race-detail-row';
  const cell = expanded.insertCell();
  cell.colSpan = row.cells.length;
  cell.id = 'profile-race-details-' + row.dataset.raceRow;
  cell.append(row.querySelector('template').content.cloneNode(true));
  row.after(expanded);
  row.classList.add('is-expanded');
  button.setAttribute('aria-controls',cell.id);
  button.setAttribute('aria-expanded','true');
}

export function bindRaceHistory(root, races, render) {
  if (!root || !races.length) return null;
  let options = {};
  function refresh(focus) {
    root.innerHTML = render(options);
    if (focus) (root.querySelector(focus) || root.querySelector('[data-race-year]'))?.focus({preventScroll:true});
  }
  root.addEventListener('change', event => {
    if (!event.target.matches('[data-race-year]')) return;
    options.year = event.target.value;
    refresh('[data-race-year]');
  });
  root.addEventListener('click', event => {
    const toggle = event.target.closest('[data-race-toggle]');
    if (toggle) {
      const key = toggle.dataset.raceToggle;
      options[key] = !options[key];
      refresh(`[data-race-toggle="${key}"]`);
    } else if (event.target.closest('[data-race-window]')) {
      options.all = !options.all;
      refresh('[data-race-window]');
    } else if (event.target.closest('.race-reset')) {
      options = {};
      refresh('[data-race-year]');
    } else {
      const row = event.target.closest('[data-race-row]');
      if (row) {
        row.querySelector('.race-open').focus({preventScroll:true});
        toggleRow(root, row);
      }
    }
  });
  return {
    setGroup(group, dimension) {
      if (dimension === 'year' && group) {
        options.year = group.key;
        options.group = null;
      } else {
        options.group = group;
      }
      refresh();
    }
  };
}
