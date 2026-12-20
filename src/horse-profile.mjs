import { careerTimeline } from './career-categories.mjs';
import { bindRaceHistory } from './race-history.mjs';
import { sourceCredit, syncTime, xPost } from './news-source.mjs';
import { submissionButton } from './news-submission.mjs';
import {icon} from './icons.mjs';
import {renderAffiliations,renderRegistration} from './life-records.mjs';
import { pedigreeCrosses } from './filtering.mjs';
import { labels } from './ux-copy.mjs';
import { escapeHtml as html, uiValue, careerSummaryText, prize, formatNumber } from './format.mjs';
import { majorWinLabel, affiliationBadge, gradePill, finishBadge } from './racing-ui.mjs';
const fact = (label,value) => {
  if (!value || String(value).trim() === '—') return '';
  return `<div class="profile-fact"><dt>${label}</dt><dd>${value}</dd></div>`;
};
const plain = value => html(value == null || value === '' ? '—' : value);
const group = (title,body,relationship='') => !body ? '' : `<section class="profile-group"><h4${relationship?` class="relationship relationship-${relationship}"`:''}>${title}</h4><dl>${body}</dl></section>`;
const explore = (key,value,style = '') => value ? `<button type="button" class="profile-explore${style ? ' ' + style : key === 'broodmare_sire' ? ' horse-link' : ''}" data-link-purpose="drill" data-profile-filter="${key}" data-value="${html(value)}">${html(value)} ${icon('arrow-right')}</button>` : '—';
function dateKey(value) {
  const match = String(value || '').match(/^(\d{4})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})$/);
  return match ? [match[1], match[2].padStart(2,'0'), match[3].padStart(2,'0')].join('-') : '';
}
const retiredEvidence = new Set(['retirement', 'retirement_decision', 'aftercare_arrival', 'retraining_admission', 'retraining_arrival_report',
  'equestrian_career', 'equestrian_result', 'post_racing_appearance', 'therapy_horse_update']);
const ridingEvidence = new Set(['riding_club_arrival', 'riding_club_arrival_report', 'riding_roster_observation', 'riding_club_update']);

// Use only registration or career evidence. Many unverified status values are sex/age strings.
export function profileStatus(vm) {
  const {status} = vm.sourceHorse;
  const cessation = vm.breeding.records.find(p => p.cessation?.date && p.cessation?.source_url)?.cessation;
  if (cessation?.reason === '死亡' || vm.news?.some(event => event.event_kind === 'death' && event.source_url)) return '已故';
  if (cessation) return '日本繁殖登记已结束';
  if (vm.breeding.records.some(p => p.role === 'stallion' && (p.fees?.length || p.stallion_stats?.length))) return '退役 · 种牡马';
  const starts = vm.racing?.records || [];
  const confirmedBroodmare = vm.breeding.records.some(p => p.role === 'broodmare' && (p.coverings?.length || p.foals?.length ||
    p.news?.some(item => item.event_kind === 'broodmare_expectation' && item.url)));
  if (confirmedBroodmare) return starts.length ? '退役 · 繁殖母马' : '繁殖母马';
  const lastRace = starts.reduce((latest,r) => dateKey(r.race_date) > latest ? dateKey(r.race_date) : latest, '');
  const datedCareer = vm.postRacing?.filter(e => e.source_url && dateKey(e.date) >= lastRace);
  if (datedCareer?.some(e => e.role === 'stallion' && e.status === 'confirmed')) return '退役 · 种牡马';
  if (datedCareer?.some(e => e.role === 'broodmare_sale')) return '繁殖拍卖成交';
  if (datedCareer?.some(e => e.status === 'confirmed' || /已退役|退役后已/.test(e.summary))) return '已退役';
  const laterNews = (vm.news || []).filter(e => {
    const date = dateKey(e.date) || (/^\d{4}-(?:0[1-9]|1[012])$/.test(e.date) ? e.date : '');
    return e.source_url && date && date >= lastRace;
  });
  if (laterNews.some(e => retiredEvidence.has(e.event_kind))) return '已退役';
  if (laterNews.some(e => ridingEvidence.has(e.event_kind))) return '乘用马记录';
  if (status === '現役') return '现役';
  if (status === '中央抹消') return '中央竞马登记已注销';
  if (status === '地方抹消') return '地方竞马登记已注销';
  if (status === '抹消') return '竞赛登记注销';
  return status === '現役外' ? '非现役登记' : '';
}

export function latestProfileEvent(vm) {
  const candidates = [];
  const add = (date,kind,title,url,source,news,race) => {
    const day = dateKey(date) || (/^\d{4}(?:-(?:0[1-9]|1[012]))?$/.test(String(date)) ? String(date) : '');
    if (day && title) candidates.push({date:day,kind,title,url,source,news,race});
  };
  for (const news of vm.news || []) {
    const date = news.date_kind === 'publication' ? syncTime(news.published_at)?.day : news.date || syncTime(news.published_at)?.day;
    add(date, news.historical ? '最近一条档案' : '近况', news.title, news.source_url, news.source_name, news);
  }
  for (const e of vm.postRacing || []) add(e.date, e.status === 'announced' ? '去向计划' : '退役后去向', e.summary, e.source_url, e.source_name);
  for (const e of vm.registration || []) add(e.date, '登记动态', e.title, e.source_url, e.source_name);
  for (const p of vm.breeding.records) {
    for (const fee of p.fees || []) {
      if (fee.fee_text && dateKey(fee.date)) {
        add(fee.date, '种牡马近况', fee.year + ' 年配种费 ' + fee.fee_text.replace('万円',' 万日元'),
          fee.source_url || p.studbook_url, fee.source_name || p.source_name || '查看来源');
      }
    }
    for (const foal of p.foals || []) {
      if (dateKey(foal.birth_date)) add(foal.birth_date, '繁殖近况', '产下' + (foal.sex ? uiValue(foal.sex,'sex').replace(/马$/, '') + '驹' : '一匹幼驹') + (foal.sire_name ? '，父马为 ' + foal.sire_name : ''), p.studbook_url, '血统书');
    }
    for (const covering of p.coverings || []) {
      if (covering.stallion_name) add(covering.cover_date,'繁殖近况','与 ' + covering.stallion_name + ' 配种',covering.source_url || p.studbook_url,covering.source_name || '血统书');
    }
  }
  for (const r of vm.racing.records) {
    const placing = r.finish > 0 ? '第 ' + r.finish + ' 名' : r.finish_note;
    add(r.race_date, '最近出赛', [r.race_name, placing].filter(Boolean).join(' · '), r.race_url, '赛果', undefined, r);
  }
  // Stable sorting keeps the more informative report when events fall on the same date.
  return candidates.sort((a,b) => b.date.localeCompare(a.date))[0];
}

export function renderHorseIdentity(vm, recent = latestProfileEvent(vm)) {
  const i = vm.identity;
  const status = profileStatus(vm);
  const basics = [i.born, i.sex && uiValue(i.sex,'sex'), i.color && uiValue(i.color,'color')].filter(Boolean);
  const post = xPost(recent?.url);
  const credit = sourceCredit(recent?.source, post);
  const headline = recent?.race?.finish > 0
    ? [recent.race.race_name && html(recent.race.race_name), finishBadge(recent.race.finish, `第 ${recent.race.finish} 名`)].filter(Boolean).join(' · ')
    : html(recent?.title || '');
  const published = syncTime(recent?.news?.published_at)?.day;
  const labelDate = recent?.news?.date_kind === 'event' ? '事项日期 · ' : published && published === recent?.date ? (post ? '原帖发布于 ' : '发布于 ') : '';
  const dateNote = published && published !== recent?.date ? `<span>发布于 <time datetime="${html(published)}">${html(published)}</time></span>` : '';
  const schedule = syncTime(recent?.news?.scheduled_for)?.day;
  const source = recent?.url && /^https:\/\//.test(recent.url)
    ? `${post ? `<span class="news-credit">${icon('social-x')}${html(credit)}</span>` : ''}<a class="profile-event-source" data-link-purpose="source" href="${html(recent.url)}" target="_blank" rel="noreferrer">${html(post ? '查看原帖' : credit || '查看来源')} ${icon('external')}</a>${dateNote}${schedule ? `<span>预定 · <time datetime="${html(schedule)}">${html(schedule)}</time></span>` : ''}` : '';
  const summary = vm.racing.summary ? careerSummaryText(vm.racing.summary) : '';
  const earnings = prize(vm.sourceHorse);
  const keyFigures = [
    summary ? `<div class="hero-career-stat"><dt>生涯战绩</dt><dd>${html(summary)}</dd></div>` : '',
    earnings !== '—' ? `<div class="hero-career-stat"><dt>累计奖金</dt><dd>${html(earnings)}</dd></div>` : '',
    vm.racing.majorWin ? `<div class="profile-highlight"><dt>代表胜鞍</dt><dd>${majorWinLabel(vm.racing.majorWin,vm.sourceHorse,{leadingGrade:true, grade:vm.racing.majorWinGrade})}</dd></div>` : '',
  ].join('');
  return `<header class="detail-head profile-lead">
    <div class="profile-title">
      <h2 id="drawerTitle" lang="ja">${plain(i.name)}</h2>
      <div class="profile-aliases">${i.english ? `<span lang="en" class="english-name">${html(i.english)}</span>` : ''}${i.chinese ? `<span lang="zh-HK" class="hk-name detail-hk">${html(i.chinese)}</span>` : ''}</div>
      ${status || i.region || i.affiliation ? `<div class="profile-bio">${status ? `<span class="profile-status">${html(status)}</span>` : ''}${i.region ? affiliationBadge(i.region) : ''}${i.affiliation && i.affiliation !== i.region ? `<span>${html(i.affiliation)}</span>` : ''}</div>` : ''}
      ${basics.length ? `<p class="profile-basics">${basics.map(plain).join(' · ')}</p>` : ''}
    </div>
    ${i.netkeibaId ? '<figure class="horse-photo" id="horsePhoto" hidden aria-label="产驹照片"></figure>' : ''}
    ${keyFigures ? `<dl class="profile-key-figures" aria-label="生涯关键数据">${keyFigures}</dl>` : ''}
    ${recent ? `<aside class="profile-latest" aria-label="最新动态"><p><strong>最新动态</strong><time datetime="${html(recent.date)}">${labelDate}${html(recent.date)}</time>${submissionButton(i.name)}</p><div class="latest-title">${headline}</div><footer>${source}${newsEvidence(recent.news)}</footer></aside>` : submissionButton(i.name)}
  </header>`;
}
export function renderSiblings(siblings) {
  if (!siblings.length) return '';
  return `<ul class="profile-siblings">${siblings.map(s=>`<li>${s.localId!=null?`<button type="button" class="profile-explore horse-link" data-link-purpose="drill" data-related-horse="${html(s.localId)}">${plain(s.name)} ${icon('arrow-right')}</button>`:`<a class="horse-link" data-link-purpose="source" href="https://db.netkeiba.com/horse/${html(s.netkeiba_id)}/" target="_blank" rel="noopener noreferrer">${plain(s.name)} ${icon('external')}</a>`} <small>${plain(s.major_win || s.achievement_class)}</small></li>`).join('')}</ul>`;
}
function newsEvidence(e) {
    if (!e) return '';
    const references = (e.supporting_sources || []).flatMap(link => {
      let url;
      try { url = new URL(link); } catch { return []; }
      if (url.protocol !== 'https:') return [];
      const label = sourceCredit('', xPost(url)) || url.hostname.replace(/^www\./, '');
      return [`<a data-link-purpose="source" href="${html(url.href)}" target="_blank" rel="noreferrer">${html(label)} ${icon('external')}</a>`];
    });
    const dateNote = e.date_basis ? `<p>${html(e.date_basis)}</p>` : '';
    return dateNote || references.length ? `<details class="news-references"><summary>${dateNote ? '日期与出处' : '佐证资料'}</summary>${dateNote}${references.join(' ')}</details>` : '';
}

const eventDay = e => e.date_kind === 'publication' ? syncTime(e.published_at)?.day || e.date : e.date || syncTime(e.published_at)?.day;

function newsArticles(events) {
  return events.map(e => {
    const social = xPost(e.source_url);
    const source = html(sourceCredit(e.source_name, social));
    const day = syncTime(e.published_at)?.day;
    const shown = eventDay(e);
    const labelDate = e.date_kind === 'event' ? '事项日期 · ' : day && day === shown ? (social ? '原帖发布于 ' : '发布于 ') : '';
    const published = day && day !== shown ? ` · 发布于 ${html(day)}` : '';
    const schedule = syncTime(e.scheduled_for)?.day;
    const evidence = newsEvidence(e);
    return `<article><small class="news-credit">${icon(social ? 'social-x' : 'book')}${social ? source + ' · ' : ''}<time datetime="${html(shown)}">${labelDate}${html(shown)}</time>${published}${schedule ? ` · 预定 · ${html(schedule)}` : ''}</small>
      <p>${html(e.title)}</p><a data-link-purpose="source" href="${html(e.source_url)}" target="_blank" rel="noreferrer">${social ? '查看原帖' : source} ${icon('external')}</a>${evidence}</article>`;
  }).join('');
}

export function renderHorseNews(events=[]) {
  if (!events.length) return '';
  const ordered = [...events].sort((a,b) => String(eventDay(b) || '').localeCompare(String(eventDay(a) || '')));
  const preview = 3;
  const more = ordered.length > preview ? `<details class="profile-news-archive">
    <summary><span>展开全部 ${ordered.length} 条动态</span><span>收起早期动态</span>${icon('chevron-down')}</summary>
    ${newsArticles(ordered.slice(preview))}
  </details>` : '';
  return `<section id="profile-news" class="profile-section horse-news"><h3>相关新闻</h3>${newsArticles(ordered.slice(0,preview))}${more}</section>`;
}

function renderNameOrigin(identity, sources) {
  const original = identity.nameOriginJa?.trim();
  const translation = identity.nameOriginZh?.trim();
  if (!original && !translation) return '';
  const record = sources.find(s => s.field === 'name_origin_ja' && s.source_horse_id === identity.netkeibaId);
  const source = record && /^https:\/\/(?:db\.sp\.netkeiba\.com|(?:(?:www|sp|app)\.)?jra\.(?:go\.)?jp)\//.test(record.url)
    ? `<a href="${html(record.url)}" data-link-purpose="source" target="_blank" rel="noreferrer" aria-label="在 ${html(record.source)} 查看马名由来">${html(record.source)} ${icon('external')}</a>` : '';
  return `<section class="profile-group name-origin"><h4>马名由来${source}</h4>
    ${original ? `<p lang="ja">${html(original)}</p>` : ''}
    ${translation ? `<p lang="zh-Hans">${html(translation)}</p>` : ''}
  </section>`;
}

function renderOwner(owner, silk) {
  if (!owner) return '';
  const color = globalThis.DuramenteColors?.clubSilk(owner);
  const mark = silk || color ? `<span class="owner-silk-color"${color ? ` style="--silk:${color}"` : ''} role="img" aria-label="${html(owner)}的胜负服">
    ${silk ? `<img src="${html(silk)}" referrerpolicy="no-referrer" alt="" loading="lazy" width="22" height="22">` : ''}
  </span>` : '';
  return `<span class="profile-owner">${mark}${explore('owner',owner)}</span>`;
}

export function renderPostRacing(events=[]) {
  if(!events.length)return '';
  const roles = {
    stallion:'种牡马', broodmare:'繁殖牝马', broodmare_sale:'繁殖母马拍卖',
    university_equestrian:'大学马术部', therapy:'马辅助治疗', entry:'马术报名',
    aftercare:'退役安养', ceremonial:'祭典御神马', retraining:'再调教',
    planned_teaser:'预定转为试情马',stallion_transition:'退役 · 种牡马去向已公布',leading:'诱导马',riding:'乘马',equestrian:'马术竞赛马',planned_riding:'预定转为乘马'};
  const entries = events.map(e => {
    const date = e.date_kind === 'publication' ? '发布于 ' : '';
    const organization = ({reported_by:'分享', buyer:'买方'})[e.organization_relation] || '机构';
    const extra = [e.competition_name && '马术名 · ' + e.competition_name,
      e.organization && organization + ' · ' + e.organization, e.location].filter(Boolean);
    return `<article>
      <header><strong>${roles[e.role] || '退役后记录'}</strong>
        <small>${date}<time datetime="${html(e.date)}">${html(e.date)}</time> · ${e.status==='announced'?'已公布计划':'已确认'}</small></header>
      ${e.competition ? `<small>${html(e.competition)}</small>` : ''}
      <p>${html(e.summary)}</p>
      ${extra.length ? `<small>${html(extra.join('　'))}</small>` : ''}
      <a data-link-purpose="source" href="${html(e.source_url)}" target="_blank" rel="noopener noreferrer">${html(e.source_name)} ${icon('external')}</a>
    </article>`;
  });
  return `<section class="profile-section post-racing" id="profile-career" data-section="career"><h3>退役后去向</h3>${entries.join('')}</section>`;
}
function siblingLink(sibling) {
  const name = html(sibling.name);
  if (sibling.localId != null) {
    return `<button type="button" class="profile-explore horse-link" data-link-purpose="drill" data-related-horse="${html(sibling.localId)}">${name} ${icon('arrow-right')}</button>`;
  }
  return `<a class="horse-link" data-link-purpose="source" href="${html(sibling.identity_source)}" target="_blank" rel="noreferrer">${name} ${icon('external')}</a>`;
}

const blackTypeOrder = { G1: 1, G2: 2, G3: 3, L: 4, LR: 4 };
function compareSiblingRaces(a, b) {
  const win = Number(b.finish === 1) - Number(a.finish === 1);
  const gradeA = blackTypeOrder[a.catalogue_designation || a.grade] ?? 5;
  const gradeB = blackTypeOrder[b.catalogue_designation || b.grade] ?? 5;
  return win || gradeA - gradeB || a.finish - b.finish || b.date.localeCompare(a.date);
}

function siblingRace(record) {
  const name = record.race.replace(/[（(](?:(?:G|Jpn)(?:III|II|I|[123])|LR?)[）)]$/, '');
  const grade = record.catalogue_designation || record.grade;
  const designation = record.designation_source && record.designation_source !== record.source_url
    ? `<a class="sibling-source" href="${html(record.designation_source)}" data-link-purpose="source" target="_blank" rel="noreferrer">分级依据 ${html(grade)} ${icon('external')}</a>`
    : '';
  return `<div class="sibling-result">
    <span class="sibling-grade">${gradePill(record.grade)}</span>
    <div class="sibling-race">
      <a href="${html(record.source_url)}" data-link-purpose="source" target="_blank" rel="noreferrer">${html(name)} ${icon('external')}</a>
      <div class="sibling-race-date"><time datetime="${dateKey(record.date)}">${html(record.date)}</time>${record.country ? `<span>${html(record.country)}</span>` : ''}${designation}</div>
    </div>
    ${finishBadge(record.finish, `第${record.finish}名`, 'sibling-place')}
  </div>`;
}

function blackTypeCard(sibling) {
  const races = [...sibling.evidence].sort(compareSiblingRaces);
  const visible = Math.max(3, races.filter(r => r.finish === 1 && (r.catalogue_designation || r.grade) === 'G1').length);
  const additional = races.slice(visible);
  return `<article class="sibling-card">
    ${siblingLink(sibling)}
    ${sibling.name_en ? `<small lang="en">${html(sibling.name_en)}</small>` : ''}
    ${races.slice(0, visible).map(siblingRace).join('')}
    ${additional.length ? `<details class="sibling-more"><summary>其余 ${additional.length} 场赛绩</summary>${additional.map(siblingRace).join('')}</details>` : ''}
  </article>`;
}

export function renderBlackType(siblings = []) {
  if (!siblings.length) return '';
  return `<section class="profile-group black-type-siblings">
    <h4>同母黑体马</h4>
    ${siblings.map(blackTypeCard).join('')}
    <p class="sibling-standard">收录分级赛、L 和 LR 赛事前三名。 <a class="sibling-source" data-link-purpose="source" href="https://www.tjcis.com/pdf/icsc24/FrontMaterial2024.pdf" target="_blank" rel="noreferrer">国际编目标准 ${icon('external')}</a></p>
  </section>`;
}

export function renderNotableSiblings(siblings = []) {
  if (!siblings.length) return '';
  return `<section class="profile-group notable-siblings">
    <h4>${siblings.every(s => s.relation === 'sibling') ? '其他知名同母马' : '其他知名近亲'}</h4>
    ${siblings.map(sibling => `<article class="sibling-card">
      ${siblingLink(sibling)}
      <small>${[sibling.role, sibling.name_zh, sibling.name_en].filter(Boolean).map(html).join(' · ')}</small>
      <p>${html(sibling.summary)}</p>
      ${sibling.offspring?.length ? `<div class="notable-foals"><span>库内产驹</span>
        ${sibling.offspring.map(foal => siblingLink({...foal, name:`#${foal.localId} ${foal.name}`})).join('')}
      </div>` : ''}
      <footer>
        ${sibling.localId != null ? `<a class="sibling-source" data-link-purpose="source" href="${html(sibling.identity_source)}" target="_blank" rel="noreferrer">亲缘 ${icon('external')}</a>` : ''}
        <a class="sibling-source" data-link-purpose="source" href="${html(sibling.performance_source)}" target="_blank" rel="noreferrer">查看赛绩 ${icon('external')}</a>
        <a class="sibling-source" data-link-purpose="source" href="${html(sibling.story_source)}" target="_blank" rel="noreferrer">相关报道 ${icon('external')}</a>
      </footer>
    </article>`).join('')}
  </section>`;
}
function crossItems(value) {
  const text = String(value || '').trim();
  if (!text || text === '—') return '';
  const rows = pedigreeCrosses(text).map(({name, form}) =>
    `<span class="cross-item"><span>${html(name)}</span> <b>${html(form.replaceAll('x', '×'))}</b></span>`
  );
  return rows.length ? `<span class="cross-list">${rows.join('')}</span>` : html(text);
}

export function renderMaternalPedigree(vm, helpers) {
  const p = vm.pedigree, d = p.dam;
  const {name, line} = p.broodmareSire || {};
  const sire = name ? explore('broodmare_sire', name, 'pedigree-link') : '';
  const color = globalThis.DuramenteColors?.bms?.[line];
  const dot = color ? `<i class="pedigree-line-dot" aria-hidden="true" style="--lineage-color:${html(color)}"></i>` : '';
  const lineage = line ? `<span class="pedigree-line">母父系 ${dot}${explore('bms_line', line, 'pedigree-link')}</span>` : '';
  const crosses = crossItems(p.crosses);
  const relatives = [
    d.name && `<div class="pedigree-mother"><dt>母马</dt><dd lang="ja">${helpers.horseDamCell(vm.sourceHorse, 'pedigree-link')}</dd></div>`,
    (sire || lineage) && `<div class="pedigree-grandsire"><dt>母父</dt><dd>${sire}${lineage}</dd></div>`,
    p.family && `<div class="pedigree-family"><dt>牝系</dt><dd>${explore('female_family',p.family,'pedigree-link')}</dd></div>`,
    crosses && `<div class="pedigree-cross"><dt>近交</dt><dd>${crosses}</dd></div>`,
  ].filter(Boolean).join('');
  const motherDetails = fact('母马出生年',plain(d.birthYear)) + fact('产驹时母龄',plain(helpers.damAgeText(vm.sourceHorse))) + fact('生产胎次',plain(d.parity)) + fact('登记产驹序次',plain(d.registeredOrder));
  return (relatives ? `<section class="profile-group mini-pedigree"><h4>母系血统</h4><dl class="pedigree-branch">${relatives}</dl><div data-mare-profile hidden></div></section>` : '') +
    (motherDetails ? `<details class="profile-method"><summary>母马资料</summary><dl>${motherDetails}</dl></details>` : '');
}
export function renderFemaleFamily(p,horse={}) {
  const values = [
    ['DP',p.dp], ['DI',p.di == null ? null : formatNumber(p.di,2)], ['CD',p.cd == null ? null : formatNumber(p.cd,2)],
  ].filter(([,value]) => value != null && value !== '');
  const points = p.points == null || p.points === '' ? '' : `<small>共 ${html(p.points)} 点</small>`;
  const reference = /^https:\/\//.test(horse.dosage_source_url||'') ? `<p><a data-link-purpose="source" href="${html(horse.dosage_source_url)}" target="_blank" rel="noopener noreferrer">Dosage 资料 ${icon('external')}</a></p>` : '';
  if (!values.length && !points && !reference) return '';
  const metrics = values.map(([label,value]) => `<div><dt>${label}</dt><dd>${html(value)}</dd></div>`).join('');
  return `<section class="profile-group dosage-summary"><h4>血统剂量${points}</h4>${metrics ? `<dl>${metrics}</dl>` : ''}${reference}</section>`;
}
export function renderRacingHistory() {
  return `<section class="race-section"><h4>${labels.history}</h4><div data-race-records></div></section>`;
}
export function renderBreedingRecords(vm,helpers) { return helpers.studSection(vm.breeding.records,vm.sourceHorse); }
function performanceRows(breakdown, dimension) {
  return breakdown[dimension].map((row, index) => {
    const figures = row.winRate == null ? `${row.records.length} 场无正式名次`
      : `<b>${(row.winRate * 100).toFixed(1)}%</b> · ${row.wins}胜/${row.n}战 · 前三 ${row.top3}/${row.n}`;
    const note = row.excluded ? `，其中 ${row.excluded} 场无正式名次` : '';
    return `<button type="button" data-race-group="${index}" data-dimension="${dimension}" aria-label="查看${html(row.key)}的${row.records.length}场比赛" aria-describedby="performance-result-${dimension}-${index}" title="共 ${row.records.length} 场${note}">
      <strong>${html(row.key)}</strong><span class="rate-track" aria-hidden="true"><i style="width:${(row.winRate ?? 0) * 100}%"></i></span>
      <span class="performance-result" id="performance-result-${dimension}-${index}">${figures}</span></button>`;
  }).join('');
}

export function renderPerformance(vm) {
  const breakdown = vm.racing.breakdown;
  const options = [['year','年度'], ['surface','场地'], ['distance','距离']];
  const excluded = breakdown.total - breakdown.valid;
  return `<section class="performance-study"><header><h4>${labels.performance}</h4>
    <library-segments class="performance-dimensions" data-segmented role="group" aria-label="竞技表现分组">${options.map(([key,label]) => `<button type="button" data-racing-dimension="${key}" aria-pressed="${key === 'year'}">${label}</button>`).join('')}</library-segments></header>
    <div class="performance-rows" aria-live="polite">${performanceRows(breakdown,'year')}</div>
    <details class="profile-method"><summary>出赛口径</summary><p>共收录 ${breakdown.total} 场，胜率和前三率按其中有正式名次的 ${breakdown.valid} 场计算。${excluded ? `另有 ${excluded} 条取消、未完成或名次缺失的记录。` : ''}分组可打开对应的逐场赛果。</p></details></section>`;
}
export function renderProfile(vm,helpers) {
  const i = vm.identity, p = vm.pedigree;
  const breeding = renderBreedingRecords(vm, helpers);
  const records = vm.racing.records.length > 0;
  const registration = renderRegistration(vm);
  const milestones = careerTimeline(vm.postRacing);
  const latest = latestProfileEvent(vm);
  // Once retired, lead with the career itself. Keep farm snapshots in related news.
  const recent = (!breeding && !milestones.length) || latest?.news?.event_kind === 'stud_fee' ? latest : null;
  const destinations = milestones.filter(e => !breeding || e.event_kind !== 'stud_fee');
  const career = renderPostRacing(destinations);
  const news = renderHorseNews((vm.news || []).filter(n => n !== recent?.news &&
    !destinations.some(e => e.source_url === n.source_url && (e.date === n.date || e.date === n.published_at))));
  const racing = records || registration;
  const hasRecords = racing || breeding || career;
  const silk = /^https:\/\//.test(i.ownerSilk || '') ? i.ownerSilk : '';
  const owner = renderOwner(i.owner, silk);
  const navigation = `<div class="profile-controls">
    <nav class="profile-sections" aria-label="资料分段">
      <a href="#profile-identity">身份与血统</a>
      ${breeding ? '<a href="#profile-breeding">繁殖生涯</a>' : ''}
      ${career ? '<a href="#profile-career">退役后去向</a>' : ''}
      ${racing ? '<a href="#profile-racing">竞赛生涯</a>' : ''}
      ${news ? '<a href="#profile-news">相关新闻</a>' : ''}
    </nav>
  </div>`;
  return {hasBreeding:Boolean(breeding),html:`${navigation}${renderHorseIdentity(vm, recent)}
    <div class="profile-columns">
      <section class="profile-section profile-sidebar" id="profile-identity" data-section="identity">
        <h3>身份与血统</h3>
        ${group('马主、练马师与牧场',fact('马主',owner)+fact('练马师',i.trainer ? `${i.region ? affiliationBadge(i.region) : ''} ${explore('trainer',i.trainer)}` : '')+fact('生产牧场',explore('breeder',i.breeder))+fact('产地',plain(i.birthplace)))}
        ${renderNameOrigin(i, vm.sources || [])}
        ${renderMaternalPedigree(vm,helpers)}${renderFemaleFamily(p,vm.sourceHorse)}
        ${renderBlackType(vm.blackType)}${renderNotableSiblings(vm.notableSiblings)}
        ${renderAffiliations(vm.affiliations, vm.raceAttributions, vm.racing.records, i.affiliation || i.region)}
      </section>
      ${hasRecords || news ? `<div class="profile-main">
      ${hasRecords ? `<div class="profile-reading-column">
        ${breeding ? `<section class="profile-section" id="profile-breeding" data-section="breeding"><h3>繁殖生涯</h3>${breeding}</section>` : ''}
        ${career}
        ${racing ? `<section class="profile-section" id="profile-racing" data-section="racing"><h3>竞赛生涯</h3>
          ${records ? `<div data-performance>${renderPerformance(vm)}</div>${renderRacingHistory()}` : ''}
          ${registration}
        </section>` : ''}
      </div>` : ''}
      ${news}
      </div>` : ''}
    </div>`};
}
export function bindProfile(root,panel,vm,helpers,actions) {
  const silkImage = root.querySelector('.owner-silk-color img');
  if (silkImage) {
    const badge = silkImage.parentElement;
    const onFailure = () => {
      if (badge.style.getPropertyValue('--silk')) {
        silkImage.remove();
        badge.setAttribute('aria-label','马主彩衣主色');
      } else {
        badge.remove();
      }
    };
    silkImage.addEventListener('error',onFailure,{once:true});
    if (silkImage.complete && !silkImage.naturalWidth) onFailure();
  }
  const raceHost = root.querySelector('[data-race-records]');
  let races;
  if (raceHost) {
    const render = options => helpers.raceRows(vm.racing.records,vm.sourceHorse,options);
    raceHost.innerHTML = render();
    races = bindRaceHistory(raceHost,vm.racing.records,render);
  }
  panel.querySelectorAll('.profile-sections a').forEach(a=>a.addEventListener('click',event=>{event.preventDefault();const section=root.querySelector(a.getAttribute('href'));section.scrollIntoView({block:'start'});section.tabIndex=-1;section.focus({preventScroll:true});}));
  root.querySelectorAll('[data-profile-filter]').forEach(b=>b.addEventListener('click',()=>actions.explore({[b.dataset.profileFilter]:b.dataset.value})));
  root.querySelectorAll('[data-related-horse]').forEach(b=>b.addEventListener('click',()=>actions.openHorse(b.dataset.relatedHorse)));
  if (!vm.racing.records.length) return;
  const performance = root.querySelector('[data-performance]');
  performance.addEventListener('click',event => {
    const dimension = event.target.closest('[data-racing-dimension]');
    if (dimension) {
      if (dimension.getAttribute('aria-pressed') !== 'true') {
        for (const option of performance.querySelectorAll('[data-racing-dimension]')) {
          option.setAttribute('aria-pressed', String(option === dimension));
        }
        performance.querySelector('.performance-rows').innerHTML = performanceRows(vm.racing.breakdown,dimension.dataset.racingDimension);
        races?.setGroup(null);
      }
      return;
    }
    const button = event.target.closest('[data-race-group]');
    if (!button) return;
    const row = vm.racing.breakdown[button.dataset.dimension][Number(button.dataset.raceGroup)];
    races?.setGroup(row,button.dataset.dimension);
    root.querySelector('.race-section').scrollIntoView({block:'start'});
  });
}
