import { finishBadge } from './racing-ui.mjs';
import { icon } from './icons.mjs';
import {escapeHtml as h, uiValue} from './format.mjs';
const norm=s=>String(s||'').replace(/[\s　]/g,'').replaceAll('（','(').replaceAll('）',')');
const recordText=v=>String(v||'').replaceAll('不受胎','未受孕').replaceAll('流産','流产').replaceAll('死産','死产').replaceAll('生後直死','出生后死亡').replaceAll('報告なし','暂无报告').replaceAll('生産予定','预计生产').replaceAll('種付せず','未配种').replaceAll('産駒は血統登録申込済ですが血統登録されていません','已提交血统登记申请，等待登记。').replaceAll('下記に輸出帰国記事があります','血统书另载有进出口记录。').replaceAll('産駒は血統登録申込をされていません','该产驹尚未申请血统登记').replaceAll('ASB mare produce: foal deceased after birth.','产驹出生后死亡。').replaceAll('ASB mare produce: missed.','未受孕。').replaceAll('ASB mare produce: parentage verified.','血统关系已核验。').replaceAll('Breednet public proof; ASB mare page is the profile link.','Breednet 繁殖记录。').replaceAll('Breednet/Racing NSW public proof; ASB mare page is the profile link.','Breednet 与 Racing NSW 繁殖记录。');
const row = (name, value) => value == null || /^\s*[-–—―]*\s*$/.test(String(value)) ? '' : `<div><dt>${h(name)}</dt><dd>${h(value)}</dd></div>`;
export function breedingOutcome(covering,foals=[]) {
 const matches=foals.filter(f=>Number(f.result_year)===Number(covering.cover_year)+1&&norm(f.sire_name)===norm(covering.stallion_name));
 const foal=matches.length===1?matches[0]:null;
 const text=[foal?.birth_date,foal?.note,covering.result,covering.note].filter(Boolean).join(' ');
 const statuses=[[/生後直死|deceased after birth|出生后死亡/i,'出生后死亡'],[/死産|死产|stillborn/i,'死产'],[/流産|流产|aborted/i,'流产'],[/不受胎|未受孕|\bmissed\b/i,'未受孕'],[/種付せず|未配种/,'未配种'],[/報告なし|暂无报告/,'尚无报告']];
 for(const [pattern,label] of statuses)if(pattern.test(text))return {label,foal};
 if(foal && /^\d{4}[.\/-]\s*\d{1,2}[.\/-]\s*\d{1,2}/.test(foal.birth_date||''))return {label:'已确认生产',foal};
 if(covering.result==='报名时已确认受胎')return {label:'报名时已确认受胎',foal};
 if(/生産予定|预计生产/.test(text))return {label:'预计生产',foal};
 // A due date is a forecast, never proof of pregnancy loss or of birth.
 return {label:covering.due_date?'有预产记录 · 结果待报告':'尚无结果报告',foal};
}
function breedingDate(value) {
 const match = String(value || '').match(/^(\d{4})[.\/-]\s*(\d{1,2})[.\/-]\s*(\d{1,2})$/);
 return match ? `${match[1]} 年 ${Number(match[2])} 月 ${Number(match[3])} 日` : '';
}
function foalIdentity(foal) {
 const url = foal.foal_url || foal.jbis_url || foal.source_url;
 const name = h(foal.foal_name || '产驹登记');
 if (foal.horse_id) return `<a class="horse-link" data-link-purpose="drill" href="?horse=${encodeURIComponent(foal.horse_id)}&profile=full">${name} ${icon('arrow-right')}</a>`;
 if (/^https:\/\//.test(url || '')) return `<a class="horse-link" data-link-purpose="source" href="${h(url)}" target="_blank" rel="noreferrer">${name} ${icon('external')}</a>`;
 return foal.foal_name ? name : '';
}
function season(year, kind, title, details, source = '') {
 return `<article class="breeding-year"><h5 aria-label="${h(year)} ${h(kind)}"><b>${h(year)}</b> <span>${h(kind)}</span></h5><div class="breeding-story">${title ? `<strong>${h(title)}</strong>` : ''}${details ? `<dl>${details}</dl>` : ''}${source}</div></article>`;
}
function foalDetails(foal) {
 const appearance = [foal.sex && uiValue(foal.sex,'sex'), foal.color && uiValue(foal.color,'color')].filter(Boolean).join(' · ');
 const identity = foalIdentity(foal);
 return row('出生日期',breedingDate(foal.birth_date)) + row('产驹',appearance) + (identity ? `<div><dt>产驹登记</dt><dd>${identity}</dd></div>` : '');
}
export function renderBreedingYears(profile) {
 const seasons = [];
 if (profile.role === 'stallion') {
  const fees = profile.fees || [], stats = profile.stallion_stats || [];
  const years = new Set([...fees, ...stats].map(entry => Number(entry.year)).filter(Boolean));
  for (const year of years) {
   const fee = fees.find(record => Number(record.year) === year) || {};
   const stat = stats.find(record => Number(record.year) === year) || {};
   const amount = String(fee.fee_text || '').replaceAll('万円', ' 万日元');
   const source = /^https:\/\//.test(fee.source_url || '') && fee.source_name ? `<a class="season-source" data-link-purpose="source" href="${h(fee.source_url)}" target="_blank" rel="noreferrer">${h(fee.source_name)} ${icon('external')}</a>` : '';
   const covers = stat.bred_total ?? fee.bred_count;
   const details = row('供用年次',String(fee.service_year ?? '').replace(/^(\d+)年目$/, '第$1年')) +
    row('配种数',covers) + row('其中纯血马',stat.bred_thoroughbred === covers ? null : stat.bred_thoroughbred) +
    row('出生',stat.births) + row('登记产驹',stat.registered_total ?? fee.registered_count) +
    row('无产驹等',stat.no_foal) + row('改配',stat.changed_mating) +
    row('出赛马',fee.runners_count) + row('胜马',fee.winners_count) + row('代表产驹',fee.representative);
   seasons.push({year, html:season(year,'供用年度',amount && `配种费 · ${amount}`,details,source)});
  }
 } else {
  const foals = profile.foals || [], paired = new Set();
  for (const cover of profile.coverings || []) {
   const {label,foal} = breedingOutcome(cover, foals);
   if (foal) paired.add(foal);
   const details = row('配种日期',breedingDate(cover.cover_date)) +
    (foal ? row(`${foal.result_year} 生产结果`,label) + foalDetails(foal) :
      row('配种结果',label) + row('预产日期',breedingDate(cover.due_date))) +
    row('饲养者',[cover.keeper_name,cover.keeper_location].filter(Boolean).join(' · ')) +
    (foal?.note ? row('生产记录',recordText(foal.note)) : '');
   seasons.push({year:cover.cover_year, html:season(cover.cover_year,'配种年度',cover.stallion_name && `配种对象 · ${cover.stallion_name}`,details)});
  }
  // A production report may exist independently of a covering, even for the same mare and year.
  for (const foal of foals) {
   if (paired.has(foal)) continue;
   const outcome = breedingDate(foal.birth_date) ? '' : recordText(foal.birth_date);
   const details = row('生产结果',outcome) + foalDetails(foal) + row('记录',recordText(foal.note));
   seasons.push({year:foal.result_year, html:season(foal.result_year,'生产记录',foal.sire_name && `父马 · ${foal.sire_name}`,details)});
  }
 }
 seasons.sort((a,b) => Number(b.year) - Number(a.year));
 return seasons.length ? `<div class="breeding-years">${seasons.map(entry => entry.html).join('')}</div>` : '';
}
export function historyNames(horse,field){return [...new Set([horse[field],...(horse.affiliation_history||[]).map(e=>e[field])].filter(Boolean))];}
export function attributionCounts(records=[]) {
 const groups=new Map();for(const r of records){if(!r.trainer||!r.source_url)continue;const g=groups.get(r.trainer)||new Map();g.set(r.race_id||r.date,r);groups.set(r.trainer,g);}
 return [...groups].map(([trainer,rows])=>({trainer,races:rows.size,wins:[...rows.values()].filter(r=>r.finish===1).length}));
}
const affiliationName = value => {
 const name = norm(value).replace(/[()]/g,'').replace(/^(JRA|NAR)/,'');
 return ({西:'栗東',東:'美浦',地:'地方'})[name] || name;
};
const districts = {
 門別:'北海道', 盛岡:'岩手', 水沢:'岩手', 浦和:'南关东', 船橋:'南关东', 大井:'南关东', 川崎:'南关东',
 金沢:'金沢', 笠松:'笠松', 名古屋:'愛知', 園田:'兵庫', 姫路:'兵庫', 高知:'高知', 佐賀:'佐賀',
};
const localRegions = new Set(['地方','西脇','小林',...Object.keys(districts),...Object.values(districts)]);
const sameRegion = (a,b) => !a || !b || a===b || (a==='地方'&&localRegions.has(b)) || (b==='地方'&&localRegions.has(a));
const observed = e => e.date || e.observed_at || '';
// The two catalogues can abbreviate the same name on the same day.
const compatibleTrainer = (a,b) => !a || !b || a===b ||
 (Math.min(a.length,b.length)>=4 && Math.abs(a.length-b.length)===1 && (a.startsWith(b)||b.startsWith(a)));

export function affiliationChanges(events=[]) {
 const groups=[];
 for (const original of [...events].sort((a,b)=>observed(a).localeCompare(observed(b)))) {
  const e={...original,trainer:norm(original.trainer),owner:norm(original.owner),affiliation:affiliationName(original.affiliation)};
  const prev=groups.at(-1);
  const compatible=prev && compatibleTrainer(prev.trainer,e.trainer) && sameRegion(prev.affiliation,e.affiliation)
    && (!prev.owner || !e.owner || prev.owner===e.owner);
  if (compatible && !['transfer','ownership_change'].includes(e.kind)) {
   if(e.trainer.length>prev.trainer.length) prev.trainer=e.trainer;
   if(e.owner) prev.owner=e.owner;
   if(e.affiliation && !(e.affiliation==='地方' && prev.affiliation)) prev.affiliation=e.affiliation;
   prev.sources.push(original);
  } else groups.push({...e,sources:[original]});
 }
 return groups.reverse();
}

// Runs at another track (in particular, JRA entries in NAR stakes) do not prove a stable change.
export function circuitSpans(races=[]) {
 const spans=[];
 const starts=races.filter(r=>r.race_url && /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(r.race_date)
  && (Number(r.finish)>0 || /^(中|中止|失|失格|競走中止)$/.test(r.finish_note)))
  .map(r=>({...r,date:r.race_date.replaceAll('/','-')})).sort((a,b)=>a.date.localeCompare(b.date));
 for(const r of starts) {
  const track=norm(r.meeting).replace(/[\d回日]/g,'');
  const region=/^(札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉)$/.test(track) ? 'JRA' : districts[track];
  if(!region) continue;
  if(spans.at(-1)?.region!==region) spans.push({region,first:r.date,tracks:new Set(),races:[]});
  const span=spans.at(-1);
  span.last=r.date;
  span.tracks.add(track);
  span.races.push(r);
 }
 return spans;
}

function months(start,end) {
 const month=s=>s.slice(0,7).replace('-','.');
 return month(start)===month(end) ? month(start) : `${month(start)} – ${month(end)}`;
}
function timeline(heading,items) {
 return `<h5>${heading}</h5><ol class="affiliation-track">${items.map(({start,end,label,info,entry})=>{
  const registration=entry?.date && entry.source_url?.startsWith('https://') ?
   `<span><a data-link-purpose="source" href="${h(entry.source_url)}" target="_blank" rel="noreferrer">${h(entry.date.replaceAll('-','.'))} 转入中央 ${icon('external')}</a></span>` : '';
  return `<li><span>${h(months(start,end))}</span><strong>${h(label)}</strong>${info ? `<small>${h(info)}</small>` : ''}${registration}</li>`;
 }).join('')}</ol>`;
}

const isCentral = value => value==='JRA' || ['美浦','栗東','中央'].includes(affiliationName(value));

// A JRA guest can run in a named NAR special carrying a local class suffix.
// Use ordinary classes, not the venue, race count or a bare "(3歳)" suffix.
function ordinaryLocalStart(race) {
 const name=norm(race.race_name).normalize('NFKC');
 if (/JPN|JRA|J交|交流|重賞|G[123I]|名古屋CC|マルチ|スター賞|フェルカド特別/i.test(name)) return false;
 if (/^(?:サラ系)?(?:一般|[2-4]歳(?:以上|以下)?(?:条件|[一二三四五六七八九十1-9]|$))/.test(name)) return true;
 if (/^(?:サラ系)?(?:[2-4]歳(?:以上|以下)?)?[BC][1-9]/.test(name)) return true;
 // Mixed B2B3 handicaps also appear in JRA invitation races.
 return /\((?:一般|[2-4]歳条件|[BC]\d+[一二三四五六七八九十組]*)\)/.test(name);
}

export function renderAffiliations(events=[],records=[],races=[],current='') {
 const groups=affiliationChanges(events.filter(e=>/^\d{4}-\d{2}-\d{2}$/.test(observed(e)) && (e.trainer || e.affiliation || e.owner))).reverse();
 const spans=circuitSpans(races);
 const changes=groups.some(g=>observed(g.sources[0])!==observed(groups[0].sources[0]));
 const local=localRegions.has(affiliationName(current)) || groups.some(g=>localRegions.has(g.affiliation));
 const substantial=spans.filter(s=>s.region==='JRA' || s.races.length>=2 || s.tracks.has(affiliationName(current)));
 const guestStarts=new Set(events.filter(e=>e.race_id && isCentral(e.affiliation)).map(e=>e.race_id));
 const central=isCentral(current) || spans.some(s=>s.region==='JRA');
 const regional=(local && new Set(substantial.map(s=>s.region)).size>1) ||
  (central && spans.some(s=>s.region!=='JRA' && s.races.some(r=>!guestStarts.has(r.race_id) && ordinaryLocalStart(r))));
 if(!changes && !regional) return '';
 const ownerChanges=new Set(groups.map(g=>g.owner).filter(Boolean)).size>1;
 const observations=[];
 for(const g of groups) {
  // A later catalogue snapshot may still name the last stable of a retired horse.
  const dated=g.sources.filter(e=>e.kind==='historical_observation');
  const evidence=dated.length ? dated : g.sources;
  const start=observed(evidence[0]), end=observed(evidence.at(-1));
  const entry=dated.find(e=>e.jra_entry)?.jra_entry;
  const label=[g.trainer,g.affiliation].filter(Boolean).join(' · ') || g.owner;
  const info=ownerChanges && g.owner && label!==g.owner ? `马主 ${g.owner}` : '';
  const previous=observations.at(-1);
  if(previous && start===previous.start) {
   previous.label=[...new Set([previous.label,label])].join(' / ');
   previous.info='同日资料并列';
   previous.end=end;
  } else observations.push({start,end,label,info,entry});
 }
 const circuits=spans.map(s=>{
  const guest=s.region!=='JRA' && s.races.every(r=>guestStarts.has(r.race_id));
  return {start:s.first,end:s.last,label:s.region==='JRA' ? 'JRA · 中央' : `地方 · ${[...s.tracks].join('、')}`,
   info:`${guest ? '中央所属 · ' : ''}${s.races.length} 场`};
 });
 const references=[...records.filter(r=>r.source_name),...events];
 const links=[...new Map(references.filter(e=>/^https?:\/\//.test(e.source_url)).map(e=>[e.source_url,e])).values()]
   .map(e=>{
    const title=e.kind==='historical_observation' && e.race_id ? `${e.date.replaceAll('-','.')} ${e.trainer}` : e.source_name || '所属记录';
    return `<a data-link-purpose="source" href="${h(e.source_url)}" target="_blank" rel="noreferrer">${h(title)} ${icon('external')}</a>`;
   });
 const counts=attributionCounts(records);
 return `<section class="profile-group affiliation-history"><h4>所属与转厩履历</h4>
  ${observations.length ? timeline('所属记录 · 首末观察月',observations) : ''}
  ${circuits.length>1 || (regional && circuits.length) ? timeline('出赛足迹 · 首末出赛月',circuits) : ''}
  <details class="profile-method"><summary>时间与来源</summary><p>月份取自所属资料和逐场赛果。跨区参赛也会留下赛场记录，转厩日期以登记为准。</p>
  ${counts.length ? `<p>有练马师署名的赛果 · ${counts.map(r=>`${h(r.trainer)} ${r.wins}胜 / ${r.races}场`).join('，')}</p>` : ''}
  ${links.join(' · ')}</details></section>`;
}
export function renderRegistration(vm) {
 const events=(vm.registration||[]).filter(e=>!((e.status==='confirmed' && /退役/.test(e.title) && !/注销|抹消|转籍/.test(e.title)) && (vm.postRacing||[]).some(c=>c.source_url && c.source_url===e.source_url && c.date===e.date && /已退役|确认退役|公布退役/.test(c.summary)))).sort((a,b)=>b.date.localeCompare(a.date)),last=[...vm.racing.records].sort((a,b)=>String(b.race_date).localeCompare(String(a.race_date)))[0];
 if(!events.length)return '';
 return `<section class="profile-group registration-history"><h4>竞赛与登记履历</h4>${last?`<p>最近出赛：${h(last.race_date)} · ${h(last.race_name)} · ${last.finish ? finishBadge(last.finish, `${last.finish}着`) : h(last.finish_note || '名次未详')}</p>`:''}${events.length?`<ol class="life-timeline">${events.map(e=>`<li><time>${h(e.date)}</time><strong>${h(e.title)}</strong><details class="profile-method"><summary>查看记录与来源</summary><p>${h(e.summary)}</p><a data-link-purpose="source" href="${h(e.source_url)}" target="_blank" rel="noreferrer">${h(e.source_name)} ${icon('external')}</a></details></li>`).join('')}</ol>`:'<p class="muted">暂无单独核实的登记变更记录。</p>'}</section>`;
}
