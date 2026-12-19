import test from 'node:test';
import assert from 'node:assert/strict';
import { datePages, filterUpdates, raceSyncSummary, recentEvents, syncTime, updateRows } from '../src/updates.mjs';

test('historical periods preserve month precision and unknown dates stay out of date filters', () => {
  const rows = [
    {historical:true, event_period:'2023-09', recorded_at:'2026-12-06', title:'入厩'},
    {historical:true, recorded_at:'2026-12-06', title:'机构记录'},
  ];
  const html = updateRows(rows);
  assert.match(html, /datetime="2023-09">2023年9月</);
  assert.match(html, /日期待考/);
  assert.match(html, /收录于 2026年12月6日/);
  assert.deepEqual(filterUpdates(rows,{date:'2026-12-06',history:true}),[]);
});

test('pages keep complete days together and cap even a single day of backfills', () => {
  const dates = ['2026-12-04','2026-12-03','2026-12-02'];
  const events = [12,20,78].flatMap((n,i) => Array.from({length:n}, (_,j) => ({id:`${i}-${j}`,event_date:dates[i]})));
  const pages = datePages(events);
  assert.deepEqual(pages.map(page => page.length), [12,20,30,30,18]);
  assert.deepEqual(pages.flat(),events);
  assert.equal(datePages(dates.map(event_date=>({event_date})),30,2).length,2);
});

test('legacy streams map to the complete results and recent feed, retaining X credit', () => {
  const race = { id:'a', horse_id:1, event_date:'2026-11-29', category:'race' };
  const post = { id:'b', horse_id:2, horse_name:'ルガル', event_date:'2026-12-04', category:'x', featured:true, source_name:'牧場', source_url:'https://x.com/farm_jp/status/123', title:'放牧中' };
  const historical = {...race,id:'c',horse_id:3,historical:true,featured:true};
  const all = [post,race,historical];
  assert.deepEqual(filterUpdates(all,{ stream:'regular' }),[race,historical]);
  assert.deepEqual(filterUpdates(all,{ stream:'featured' }),[post,race]);
  assert.deepEqual(filterUpdates(all,{ category:'x', date:'2026-12-04', horse:'2' }),[post]);
  assert.deepEqual(recentEvents(all),[post]);
  assert.match(updateRows([post]), /牧場 · @farm_jp/);
  assert.match(updateRows([post]), /查看原帖/);
  assert.doesNotMatch(updateRows([{...post, source_url:'javascript:alert(1)'}]), /href="javascript:/);
});

test('sync dates use the Japan racing calendar across midnight', () => {
  assert.deepEqual(syncTime('2026-12-01T16:27:32.801732+00:00'), { day:'2026-12-02',label:'2026年12月2日 01:27 JST' });
  assert.equal(syncTime('invalid'), null);
  assert.equal(syncTime(null), null);
});

test('original X links keep their identity across URL variants and carry accurate credit', async () => {
  const { xPost, sourceCredit } = await import('../src/news-source.mjs');
  const link = 'https://x.com/kandai_uma/status/2128797536416887137';
  assert.equal(xPost('https://mobile.twitter.com/kandai_uma/status/2128797536416887137/photo/1?s=20').href, link);
  assert.equal(xPost('https://x.com/i/web/status/123').handle, '');
  assert.equal(xPost('https://x.com/i/status/123').href, 'https://x.com/i/web/status/123');
  for (const invalid of ['https://x.com/farm','https://notx.com/farm/status/23','https://source@x.com/farm/status/23','https://x.com:444/farm/status/23','http://x.com/farm/status/23']) assert.equal(xPost(invalid),null);
  assert.equal(sourceCredit('関西大学 · @KANDAI_UMA',xPost(link)),'関西大学 · @KANDAI_UMA');
  const row = updateRows([{category:'career',title:'入厩',horse_id:170,event_date:'2026-12-02',published_at:'2026-12-02T16:00:00Z',source_name:'関西大学',source_url:link}]);
  assert.match(row,/退役与繁殖/);
  assert.match(row,/関西大学 · @kandai_uma/);
  assert.match(row,/原帖发布于 2026年12月3日/);
  assert.match(row,/查看原帖/);
});

test('independent news tracks retain success, most recent failed attempt and unconfigured RSS', async () => {
  const { newsSyncContent } = await import('../src/updates.mjs');
  const html = newsSyncContent({last_success_at:'2026-11-30',last_attempt_at:'2026-12-01T16:00:00Z',last_attempt_status:'failed',scanned_horses:0,pending_count:0,sources:[{key:'x_rss',status:'not_configured'},{key:'media',status:'partial'}]});
  assert.match(html,/最近成功 · 2026年11月30日/);
  assert.match(html,/最近尝试 · 2026年12月2日 01:00 JST · 失败/);
  assert.match(html,/X RSS.*未配置/);
  assert.match(html,/公开赛马媒体.*部分完成/);
  assert.match(html,/已查 0 匹 · 待审 0 条/);
  assert.doesNotMatch(newsSyncContent(null),/0 匹|正常|失败/);
  for (const completed of [600,0]) {
    const incomplete = newsSyncContent({scanned_horses:726,keyword_horses:completed});
    assert(incomplete.includes(`马名检索 ${completed}/726 匹`));
    assert.doesNotMatch(incomplete,/已查 726 匹/);
  }
  assert.match(newsSyncContent({scanned_horses:726,keyword_horses:726}),/已查 726 匹/);
});

test('publication-only originals are dated by their release, while a future outing stays a plan', () => {
  const post = {id:'b',title:'下周出赛予定',horse_id:36,category:'x',date_kind:'publication',event_date:null,published_at:'2026-12-03',scheduled_for:'2026-12-15',source_url:'https://x.com/shiraoifarm/status/123'};
  assert.deepEqual(filterUpdates([post],{date:'2026-12-03'}),[post]);
  assert.deepEqual(filterUpdates([post],{date:'2026-12-15'}),[]);
  const markup = updateRows([post]);
  assert.match(markup,/datetime="2026-12-03"/);
  assert.match(markup,/原帖发布于 2026年12月3日/);
  assert.match(markup,/预定 · 2026年12月15日/);
});

test('race sync keeps the accepted snapshot visible while a restricted source pauses', () => {
  const saved = {last_success_at:'2026-12-01T05:00:00Z', checked_horses:48, updated_horses:8};
  const blocked = {...saved, last_attempt_at:'2026-12-02T03:20:00Z', last_attempt_status:'access_blocked', consecutive_blocked:2};
  const html = raceSyncSummary(blocked);
  assert.match(html,/上次成功核对 · 2026年12月1日 14:00 JST<\/p><p>核对 48 匹 · 更新 8 匹<\/p><p>最近尝试 · 2026年12月2日 12:20 JST · 访问受限（连续 2 轮）/);
  assert.match(html,/暂停，保留上次核对数据/);
  assert.doesNotMatch(html,/失败/);
  assert.match(raceSyncSummary({...blocked,last_attempt_detail:'<事件>'}),/&lt;事件&gt;/);
  const failed = raceSyncSummary({...blocked,last_attempt_status:'failed'});
  assert.match(failed,/最近尝试.*失败/);
  assert.doesNotMatch(failed,/访问受限|暂停|连续/);
  const unchanged = raceSyncSummary({...saved, last_attempt_at:saved.last_success_at, last_attempt_status:'success', updated_horses:0});
  assert.match(unchanged,/上次成功核对 · 2026年12月1日 14:00 JST<\/p><p>核对 48 匹 · 更新 0 匹/);
  assert.doesNotMatch(raceSyncSummary(saved),/最近尝试|访问受限|暂停/);
});

test('latest published dates separate race days and news, ignoring backfill and collection dates', async () => {
  const {latestUpdateDates, newsSyncContent} = await import('../src/updates.mjs');
  const rows = [
    {type:'news',date_kind:'publication',published_at:'2026-12-13',scheduled_for:'2026-12-27'},
    {type:'race',event_date:'2026-12-14',recorded_at:'2026-12-15'},
    {type:'news',event_date:'2026-12-15',historical:true},
    {type:'race',event_date:'2026-12-11'},
  ];
  assert.equal(latestUpdateDates(rows),'最新赛果 2026-12-14 · 最新近况 2026-12-13');
  assert.equal(latestUpdateDates(rows.slice(1)), '最新赛果 2026-12-14');
  assert.equal(latestUpdateDates([]), '');
  assert.match(newsSyncContent({pending_count:2}), /待审线索经核实/);
  assert.match(raceSyncSummary({last_attempt_status:'failed',last_attempt_detail:'<错误>'}), /&lt;错误&gt;/);
});

test('news merges old and new reporting, including career changes, by event or publication year', () => {
  const interview = {type:'news', category:'news', horse_id:1, horse_name:'ドゥレッツァ',
    date_kind:'publication', published_at:'2024-03-06', recorded_at:'2026-12-15',
    historical:true, title:'赢下菊花赏后休整', source_name:'ラジオNIKKEI'};
  const oldPost = {...interview, category:'x', horse_id:3, date_kind:'event', event_date:'2023-12-31'};
  const rows = [interview, oldPost, {...interview, historical:false}, {...interview, category:'career'},
    {...interview, type:'race', category:'race'}];
  const stream = 'archive';
  const byHorse = [interview, rows[2], rows[3]];
  assert.deepEqual(filterUpdates(rows,{stream}), rows.slice(0,-1));
  assert.deepEqual(filterUpdates(rows,{stream:'news'}), rows.slice(0,-1));
  assert.deepEqual(filterUpdates(rows,{stream,year:'2023'}), [oldPost]);
  assert.deepEqual(filterUpdates(rows,{stream,year:'2024',q:'菊花赏'}), byHorse);
  assert.deepEqual(filterUpdates(rows,{stream,horse:'1',q:' ｎｉｋｋｅｉ '}), byHorse);
  assert.deepEqual(filterUpdates(rows,{stream,horse:'1',q:'ドゥレッツァ'}), byHorse);
  assert.deepEqual(filterUpdates(rows,{stream,year:'2026'}), []);
  assert.deepEqual(filterUpdates(rows,{q:'abc',year:'2020'}), []);
});

test('archived stories keep primary and secondary references with no duplicates or unsafe links', () => {
  const source_url = 'https://www.radionikkei.jp/keiba_article/news/story.html';
  const farm = 'https://uma-furusato.com/winner/story.html';
  const story = { title:'赛后采访', historical:true, source_url, supporting_sources:[farm, farm, source_url, 'javascript:alert(1)'] };
  const html = updateRows([story], {archive:true});
  assert.equal(html.match(/data-link-purpose="source"/g).length, 2);
  assert.match(html, /牧场访谈/);
  assert.doesNotMatch(html, /javascript:|新增历史资料/);
  assert.match(updateRows([story]), /新增历史资料/);
});
