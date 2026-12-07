import { bindRaceHistory } from './race-history.mjs';
import { sourceCredit, syncTime, xPost } from './news-source.mjs';
import { submissionButton } from './news-submission.mjs';
import {icon} from './icons.mjs';
import {renderAffiliations,renderRegistration} from './life-records.mjs';
import { labels, conceptIntro } from './ux-copy.mjs';
import { escapeHtml as html, uiValue, careerSummaryText, prize, formatNumber } from './format.mjs';
import { majorWinLabel, affiliationBadge } from './racing-ui.mjs';
const fact = (label,value) => {
  if (!value || String(value).trim() === '—') return '';
  return `<div class="profile-fact"><dt>${label}</dt><dd>${value}</dd></div>`;
};
const plain = value => html(value == null || value === '' ? '—' : value);
const group = (title,body,relationship='') => !body ? '' : `<section class="profile-group"><h4${relationship?` class="relationship relationship-${relationship}"`:''}>${title}</h4><dl>${body}</dl></section>`;
const explore = (key,value) => value ? `<button type="button" class="profile-explore${key === 'broodmare_sire' ? ' horse-link' : ''}" data-link-purpose="drill" data-profile-filter="${key}" data-value="${html(value)}">${html(value)} ${icon('arrow-right')}</button>` : '—';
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
  if (vm.postRacing?.some(e => e.source_url && dateKey(e.date) >= lastRace && (e.status === 'confirmed' || /已退役|退役后已/.test(e.summary)))) return '已退役';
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
  const add = (date,kind,title,url,source,news) => {
    const day = dateKey(date) || (/^\d{4}(?:-(?:0[1-9]|1[012]))?$/.test(String(date)) ? String(date) : '');
    if (day && title) candidates.push({date:day,kind,title,url,source,news});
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
    add(r.race_date, '最近出赛', [r.race_name, placing].filter(Boolean).join(' · '), r.race_url, '赛果');
  }
  // Stable sorting keeps the more informative report when events fall on the same date.
  return candidates.sort((a,b) => b.date.localeCompare(a.date))[0];
}

export function renderHorseIdentity(vm, recent = latestProfileEvent(vm), archive = '') {
  const i = vm.identity;
  const status = profileStatus(vm);
  const basics = [i.born, i.sex && uiValue(i.sex,'sex'), i.color && uiValue(i.color,'color')].filter(Boolean);
  const post = xPost(recent?.url);
  const credit = sourceCredit(recent?.source, post);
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
    vm.racing.majorWin ? `<div class="profile-highlight"><dt>代表胜鞍</dt><dd>${majorWinLabel(vm.racing.majorWin,vm.sourceHorse,{leadingGrade:true, evidence:vm.racing.majorWinEvidence})}</dd></div>` : '',
  ].join('');
  return `<header class="detail-head profile-lead">
    <div class="profile-title">
      <h2 id="drawerTitle" lang="ja">${plain(i.name)}</h2>
      <div class="profile-aliases">${i.english ? `<span lang="en" class="english-name">${html(i.english)}</span>` : ''}${i.chinese ? `<span lang="zh-HK" class="hk-name detail-hk">${html(i.chinese)}</span>` : ''}</div>
      ${status || i.region ? `<div class="profile-bio">${status ? `<span class="profile-status">${html(status)}</span>` : ''}${i.region ? affiliationBadge(i.region) : ''}</div>` : ''}
      ${basics.length ? `<p class="profile-basics">${basics.map(plain).join(' · ')}</p>` : ''}
    </div>
    ${i.netkeibaId ? '<figure class="horse-photo" id="horsePhoto" hidden aria-label="产驹照片"></figure>' : ''}
    ${keyFigures ? `<dl class="profile-key-figures" aria-label="生涯关键数据">${keyFigures}</dl>` : ''}
    ${recent || archive ? `<aside class="profile-latest" aria-label="最近动态"><p><strong>${html(recent?.kind || '近况')}</strong>${recent ? `<time datetime="${html(recent.date)}">${labelDate}${html(recent.date)}</time>` : ''}${submissionButton(i.name)}</p>${recent ? `<div class="latest-title">${html(recent.title)}</div>` : ''}<footer>${source}${newsEvidence(recent?.news)}${archive}</footer></aside>` : submissionButton(i.name)}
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
      const host = url.hostname.replace(/^www\./, '');
      return [`<a data-link-purpose="source" href="${html(url.href)}" target="_blank" rel="noreferrer">${html(host)} ${icon('external')}</a>`];
    });
    const dateNote = e.date_basis ? `<p>${html(e.date_basis)}</p>` : '';
    return dateNote || references.length ? `<details class="news-references"><summary>${dateNote ? '日期与出处' : '佐证资料'}</summary>${dateNote}${references.join(' ')}</details>` : '';
}

const eventDay = e => e.date_kind === 'publication' ? syncTime(e.published_at)?.day || e.date : e.date || syncTime(e.published_at)?.day;

function newsArticles(events) {
  const ordered = [...events].sort((a,b) => String(eventDay(b) || '').localeCompare(String(eventDay(a) || '')));
  return ordered.map(e => {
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
  return events.length ? `<section class="profile-group horse-news"><h4>近况</h4>${newsArticles(events)}</section>` : '';
}
export function renderPostRacing(events=[]) {
  if(!events.length)return '';
  const roles={planned_teaser:'预定转为试情马',stallion_transition:'退役 · 种牡马去向已公布',leading:'诱导马',riding:'乘马',equestrian:'马术竞赛马',planned_riding:'预定转为乘马'};
  return `<section class="profile-group post-racing"><h4>退役后去向</h4>${[...events].sort((a,b)=>b.date.localeCompare(a.date)).map(e=>`<article><strong>${roles[e.role]||'退役后记录'}</strong><small>${html(e.date)} · ${e.status==='announced'?'已公布计划':'已确认'}</small><p>${html(e.summary)}</p>${e.organization?`<small>所属 · ${html(e.organization)}</small>`:''}${e.location?`<small>地点 · ${html(e.location)}</small>`:''}<a data-link-purpose="source" href="${html(e.source_url)}" target="_blank" rel="noopener noreferrer">${html(e.source_name)} ${icon('external')}</a></article>`).join('')}</section>`;
}
export function renderBlackType(siblings=[],audit) {
  if (!siblings.length && !audit) return '';
  const evidence = `<details class="profile-method"><summary>${siblings.length ? '收录说明与来源' : '同母马核查记录'}</summary>${audit?`<p>${audit.siblings_listed===null?'完整同母名单尚待核实。':`同母名单 ${audit.siblings_listed} 匹，已核对赛绩 ${audit.histories_checked} 匹；${audit.source_no_records||0} 匹源站暂无赛绩，${audit.histories_unavailable} 匹资料暂未取得，${audit.designation_review} 匹涉及待核定的赛事资格，仍待核对。`}${audit.note?`<br>${html(audit.note)} <a data-link-purpose="source" href="${html(audit.source_url)}" target="_blank" rel="noreferrer">核查来源 ${icon('external')}</a>`:''}</p>`:''}<p>收录同母马在国际编目平地分级赛、Listed 和 LR 的前三名赛绩，按每场比赛的编目资格核对。</p><a data-link-purpose="source" href="https://www.tjcis.com/pdf/icsc24/FrontMaterial2024.pdf" target="_blank" rel="noreferrer">国际编目标准 ${icon('external')}</a></details>`;
  if (!siblings.length) return evidence;
  return `<section class="profile-group"><h4>同母黑体马</h4><ul class="profile-siblings">${siblings.map(s=>`<li>${s.localId?`<button type="button" class="profile-explore horse-link" data-link-purpose="drill" data-related-horse="${s.localId}">${html(s.name)} ${icon('arrow-right')}</button>`:`<a class="horse-link" data-link-purpose="source" href="${html(s.identity_source)}" target="_blank" rel="noreferrer">${html(s.name)} ${icon('external')}</a>`}<small>${s.evidence.slice(0,3).map(e=>`<a data-link-purpose="source" href="${html(e.source_url)}" target="_blank" rel="noreferrer">${html(e.date)} ${html(e.race.replace(/[（(](?:G|Jpn)(?:III|II|I|[123])[）)]$/,''))} · ${html(e.grade)} 第${e.finish}名 ${icon('external')}</a>${e.designation_source?` · <a data-link-purpose="source" href="${html(e.designation_source)}" target="_blank" rel="noreferrer">资格依据 ${html(e.catalogue_designation)} ${icon('external')}</a>`:''}`).join('<br>')}</small></li>`).join('')}</ul>${evidence}</section>`;
}
export function renderNotableSiblings(siblings=[]) {
 if(!siblings.length)return '';
 return `<section class="profile-group notable-siblings"><h4>其他知名同母马</h4>${siblings.map(s=>`<article><a class="horse-link" data-link-purpose="source" href="${html(s.identity_source)}" target="_blank" rel="noreferrer">${html(s.name)} · ${html(s.name_en)} ${icon('external')}</a><small>${html(s.role)}</small><p>${html(s.summary)}</p><details class="profile-method"><summary>成绩分类</summary><p>${html(s.classification)}</p></details><a data-link-purpose="source" href="${html(s.performance_source)}" target="_blank" rel="noreferrer">查看赛绩 ${icon('external')}</a> · <a data-link-purpose="source" href="${html(s.story_source)}" target="_blank" rel="noreferrer">相关报道 ${icon('external')}</a></article>`).join('')}</section>`;
}
export function renderMaternalPedigree(vm, helpers) {
  const p = vm.pedigree, d = p.dam;
  const relatives = [
    d.name && `<div class="pedigree-mother"><dt>母马</dt><dd lang="ja">${helpers.horseDamCell(vm.sourceHorse)}</dd></div>`,
    p.broodmareSire?.name && `<div class="pedigree-grandsire"><dt>母父</dt><dd>${explore('broodmare_sire',p.broodmareSire.name)}</dd></div>`,
    p.family && `<div class="pedigree-family"><dt>牝系</dt><dd>${explore('female_family',p.family)}</dd></div>`,
  ].filter(Boolean).join('');
  const motherDetails = fact('母马出生年',plain(d.birthYear)) + fact('产驹时母龄',plain(helpers.damAgeText(vm.sourceHorse))) + fact('生产胎次',plain(d.parity)) + fact('登记产驹序次',plain(d.registeredOrder));
  return (relatives ? `<section class="profile-group mini-pedigree"><h4>母系血统</h4><dl class="pedigree-branch">${relatives}</dl></section>` : '') +
    (motherDetails ? `<details class="profile-method"><summary>母马资料</summary><dl>${motherDetails}</dl></details>` : '');
}
export function renderFemaleFamily(p,helpers,horse={}) {
  const values = [
    ['DP',p.dp], ['DI',p.di == null ? null : formatNumber(p.di,2)], ['CD',p.cd == null ? null : formatNumber(p.cd,2)],
  ].filter(([,value]) => value != null && value !== '');
  const terms = fact('母父系',p.broodmareSire.line ? explore('bms_line',p.broodmareSire.line) : '') + fact('近交',p.crosses ? helpers.crossItems(p.crosses) : '') + fact('剂量总点数',p.points == null ? '' : html(p.points));
  const reference = /^https:\/\//.test(horse.dosage_source_url||'') ? `<p><a data-link-purpose="source" href="${html(horse.dosage_source_url)}" target="_blank" rel="noopener noreferrer">这匹马的 Dosage 资料 ${icon('external')}</a></p>` : '';
  const data = values.length ? `<section class="profile-group dosage-summary"><h4>血统剂量</h4><dl>${values.map(([label,value]) => `<div><dt>${label}</dt><dd>${html(value)}</dd></div>`).join('')}</dl></section>` : '';
  return data + (data || terms || reference ? `<details class="profile-method"><summary>血统细目与术语</summary>${terms ? `<dl>${terms}</dl>` : ''}${reference}${conceptIntro('family')}${conceptIntro('cross')}${conceptIntro('dosage')}</details>` : '');
}
export function renderRacingSummary(vm) {
  const summary = vm.racing.summary;
  const earnings = prize(vm.sourceHorse);
  const lines = (summary ? fact(labels.career,plain(careerSummaryText(summary))) : '') + (earnings !== '—' ? fact('累计奖金',plain(earnings)) : '');
  return lines ? group('生涯概览',lines) : '';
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
  const recent = latestProfileEvent(vm);
  const earlierNews = (vm.news || []).filter(event => event !== recent?.news);
  const historical = earlierNews.filter(event => event.historical);
  const archiveNews = historical.length ? `<details class="news-archive"><summary>查看早期记录（${historical.length}）</summary>${newsArticles(historical)}</details>` : '';
  const current = earlierNews.filter(event => !event.historical);
  const news = renderHorseNews(current);
  const otherNews = renderHorseNews([...current]
    .sort((a,b) => String(b.date).localeCompare(String(a.date))).slice(0, 1));
  const career = renderPostRacing(vm.postRacing);
  const racing = records || registration || news || career;
  const links = [
    ['netkeiba', i.netkeibaId && `https://db.netkeiba.com/horse/${i.netkeibaId}/`],
    ['JBIS', i.jbisId && `https://www.jbis.or.jp/horse/${i.jbisId}/`],
  ].filter(([,url]) => url);
  const archive = [...vm.sources];
  const silk = vm.sourceHorse.owner_color_url;
  if (i.owner && /^https:\/\//.test(silk || '') && i.region !== '地方' && !String(vm.sourceHorse.affiliation || '').includes('地方')) {
    links.push([`${i.owner} · 马主服色`, silk]);
  }
  for (const [name,url] of links) {
    archive.push({source:name,url});
  }
  const related = [
    ['母父','broodmare_sire',p.broodmareSire.name],
    ['牝系','female_family',p.family],
    ['生产牧场','breeder',i.breeder],
  ].filter(([, ,value]) => value);
  const navigation = `<div class="profile-controls">
    <library-segments class="profile-modes" data-segmented role="group" aria-label="资料显示方式"><button type="button" data-profile="quick">快速查看</button><button type="button" data-profile="full">完整资料</button></library-segments>
    <nav class="profile-sections" aria-label="资料分段"><a href="#profile-identity">身份与血统</a>${racing ? '<a href="#profile-racing">竞赛生涯</a>' : ''}${breeding ? '<a href="#profile-breeding">繁殖生涯</a>' : ''}</nav>
  </div>`;
  return {hasBreeding:Boolean(breeding),html:`${navigation}${renderHorseIdentity(vm, recent, archiveNews)}
    <div class="profile-quick">
      ${renderRacingSummary(vm)}${otherNews}${career}
      ${related.length ? group('相关产驹',related.map(([name,key,value]) => fact(name,explore(key,value))).join('')) : ''}
    </div>
    <div class="profile-columns">
      <section class="profile-section" id="profile-identity" data-section="identity"><h3>身份与血统</h3>
        ${renderMaternalPedigree(vm,helpers)}${renderFemaleFamily(p,helpers,vm.sourceHorse)}
        ${group('马主、练马师与牧场',fact('马主',explore('owner',i.owner))+fact('练马师',i.trainer ? `${i.region ? affiliationBadge(i.region) : ''} ${explore('trainer',i.trainer)}` : '')+fact('生产牧场',explore('breeder',i.breeder))+fact('产地',plain(i.birthplace)))}
        ${renderAffiliations(vm.affiliations,vm.raceAttributions)}${renderBlackType(vm.blackType,vm.siblingAudit)}${renderNotableSiblings(vm.notableSiblings)}
      </section>
      <div class="profile-reading-column">${racing ? `<section class="profile-section" id="profile-racing" data-section="racing"><h3>竞赛生涯</h3>
        ${news}${registration}${career}${records ? `<div data-performance>${renderPerformance(vm)}</div>${renderRacingHistory()}` : ''}
      </section>` : ''}
      ${breeding ? `<section class="profile-section" id="profile-breeding" data-section="breeding"><h3>繁殖生涯</h3>${breeding}</section>` : ''}
      ${helpers.detailSources(archive, vm.breeding.records)}</div>
    </div>`};
}
export function bindProfile(root,panel,state,writeUrlState,vm,helpers,actions) {
  const raceHost = root.querySelector('[data-race-records]');
  let races;
  function setMode(mode) {
    state.profile = mode;
    panel.dataset.profile = mode;
    panel.querySelectorAll('button[data-profile]').forEach(button =>
      button.setAttribute('aria-pressed',String(button.dataset.profile === mode)));
    if (mode === 'full' && raceHost && !races) {
      const render = options => helpers.raceRows(vm.racing.records,vm.sourceHorse,options);
      raceHost.innerHTML = render();
      races = bindRaceHistory(raceHost,vm.racing.records,render);
    }
  }
  setMode(state.profile || 'quick');
  panel.querySelectorAll('[data-profile]').forEach(b=>b.addEventListener('click',()=>{setMode(b.dataset.profile);writeUrlState('replace');}));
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
