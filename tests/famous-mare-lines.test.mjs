import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMareLines, mareIndex, matchingLines, profileLine, maternalPath } from '../src/famous-mare-lines.mjs';
import { createRouter } from '../src/router.mjs';
import { state } from '../src/state.mjs';

const data = path => JSON.parse(readFileSync(new URL('../data/' + path + '.json', import.meta.url)));
const catalogue = data('famous_mare_lines');
const horses = data('horses');
const index = mareIndex(catalogue, horses);

test('the curated gallery uses 16 historical headings in editorial order', () => {
  const all = matchingLines(index, 'all'), jp = matchingLines(index, 'japan'), abroad = matchingLines(index, 'overseas');
  assert.deepEqual(all.map(f => f.nameZh), [
    'Miesque 系', '德国 Schwarzgold（S 系）', '气槽一族（ダイナカール系）', '秀发生风系',
    'フロリースカツプ系（含シラオキ系）', 'バレークイーン系', 'ケイティーズ（Katies）系',
    'ステラマドリッド系', 'クラフティワイフ系', 'ソニンク系', 'ビューチフルドリーマー系',
    '玫瑰一族（ローザネイ系）', '绯红一族（スカーレットインク系）', 'ベガ系（アンティックヴァリュー系）',
    'ダイナサッシュ系（ロイヤルサッシュ系）', 'ダンス一族（ダンシングキイ系）',
  ]);
  assert.deepEqual([all.length,jp.length,abroad.length],[16,14,2]);
  assert.deepEqual(abroad.map(f=>f.id), ['miesque','schwarzgold']);
  assert.equal(jp.flatMap(f=>f.members).length,60);
  assert.equal(all.flatMap(f=>f.members).length,74);
  assert.equal(index.byFoal.size,74);
  assert.equal(jp.some(f=>abroad.includes(f)),false);
  for (const f of all) {
    assert(f.members.length);
    assert.doesNotMatch(f.nameZh, /母系|小岩井/);
    for (const m of f.members) assert.equal(m.horse.id,m.foalId);
  }
  for (const i of [1,4,7,58]) assert(!index.byFoal.has(i));
  assert.equal(index.byFoal.get(624).member.branch.id,'shiraoki');
  assert.equal(index.byFoal.get(624).line.id,'florries-cup');
});

test('search finds each merged family by stud book spelling, champion, import or nickname', () => {
  for (const [text,key] of [['牛柳','schwarzgold'],['ｻﾘｰﾁｪ','schwarzgold'],['ＭＩＥＳＱＵＥ','miesque'],
     ['Southern Stars','schwarzgold'],['胜多利大','schwarzgold'],['曼哈顿咖啡','schwarzgold'],
     ['アタブ','miesque'],['Loves Only Me','miesque'],['愈战愈劲','miesque'],['贤德之君','miesque'],
     ['大震撼','wind-in-her-hair'],['秀发生风','wind-in-her-hair'],['風中秀髮','wind-in-her-hair'],
     ['风中秀发','wind-in-her-hair'],['ウインドインハーヘア','wind-in-her-hair'],['wind in her hair','wind-in-her-hair'],
     ['シラオキ','florries-cup'],['クラフテイワイフ','crafty-wife']]) {
    assert.deepEqual(matchingLines(index,'all',text).map(f=>f.id),[key],text);
  }
  for (const term of ['牛柳','自由岛','领衔','ミスタージーティー']) {
    assert.equal(matchingLines(index,'japan',term).length,0);
  }
  assert.equal(index.byBranch.get('atab'),'miesque');
  for(const key of ['salomina','southern-stars','stacelita']) assert.equal(index.byBranch.get(key),'schwarzgold');
});

test('all 74 profiles share the correct complete chain without repeating the crosses', () => {
  const changed = horses.map(h => h.id === 6 ? {...h, name:'新登记名', hkjc_name_zh:'', major_win:'新胜鞍', earnings_netkeiba:123} : h);
  const live = mareIndex(catalogue,changed);
  assert.equal(live.byFoal.get(6).member.name,'新登记名');
  assert.equal(live.byFoal.get(6).member.horse.earnings_netkeiba,123);
  assert.equal(live.byFamily.get('miesque').representatives.find(n=>n.foalId===6).performance,'新胜鞍');
  for (const entry of index.byFoal.values()) {
    const card = profileLine(entry);
    assert.doesNotMatch(card, /mare-crosses|mare-branch|S\d×M\d|…/);
    assert.match(card, /class="mare-path"/);
    assert.ok(card.includes(entry.line.nameZh));
    assert.ok(card.includes('mare=' + entry.line.id));
    assert.ok(card.includes('查看这个家族的 ' + entry.line.members.length + ' 匹产驹'));
    assert.equal((card.match(/<li/g) || []).length, entry.member.damPath.length + 1);
  }
  assert.match(maternalPath(index.byFoal.get(6).member),/S4×M4/);
  assert.match(maternalPath(index.byFoal.get(88).member),/S4×M3/);
  assert.match(profileLine(index.byFoal.get(702)),/エアグルーヴ/);
  assert.equal(index.byFoal.get(26).member.name,'活快美韵');
  assert.equal(index.byFoal.get(647).line.id,'schwarzgold');
});

test('the profile slot is removed for every non-member and mismatched dam', async () => {
  let reads = 0;
  const gallery = createMareLines({
    fetchStaticData: async () => { reads++; return catalogue; },
    getStaticHorses: async () => horses,
  });
  let shown = 0;
  for (const h of [...horses, {...horses.find(h=>h.id===2),dam:'wrong dam'}]) {
    const host = { isConnected:true, hidden:true, remove(){ this.isConnected=false; }, querySelector:()=>({}) };
    await gallery.attach(host,h);
    if (host.isConnected) {
      assert.equal(host.hidden,false);
      assert.ok(index.byFoal.has(h.id));
      assert.match(host.innerHTML,/名牝系归属/);
      shown++;
    } else {
      assert.equal(host.innerHTML,undefined);
      assert(!index.byFoal.has(h.id) || h.dam==='wrong dam');
    }
  }
  assert.equal(shown,74);
  assert.equal(reads,1);
});

test('deep links target only the pedigree family panel and preserve a profile id', () => {
  const model = {...state};
  const location = {pathname:'/',search:'?view=pedigree&pedigree=family&mare=florries-cup&horse=667',hash:''};
  const router = createRouter(model,location,{});
  router.readUrlState();
  assert.equal(model.mare, 'florries-cup');
  assert.match(router.urlForState(),/mare=florries-cup&horse=667/);
  model.pedigree = 'dosage';
  assert.doesNotMatch(router.urlForState(), /mare=/);
});
