import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mareIndex, matchingLines, profileLine, maternalPath } from '../src/famous-mare-lines.mjs';
import { createRouter } from '../src/router.mjs';
import { state } from '../src/state.mjs';

const data = path => JSON.parse(readFileSync(new URL('../data/' + path + '.json', import.meta.url)));
const catalogue = data('famous_mare_lines');
const horses = data('horses');
const index = mareIndex(catalogue, horses);

test('family views overlap only in the five dual entries, with each foal present once', () => {
  const all = matchingLines(index, 'all'), jp = matchingLines(index, 'japan'), abroad = matchingLines(index, 'overseas');
  assert.deepEqual([all.length,jp.length,abroad.length],[61,28,38]);
  assert.equal(index.byFoal.size,116);
  assert.deepEqual(jp.filter(f => abroad.includes(f)).map(f => f.id).sort(),
    ['donna-blini','listen','loves-only-me','malpensa','stacelita']);
  for (const f of all) {
    assert(f.members.length);
    for (const m of f.members) assert.equal(m.horse.id,m.foalId);
  }
  for (const [region,count] of Object.entries({'德国':6,'法国':6,'英国与爱尔兰':7,'北美':9,'南美':5,'澳新':5})) {
    assert.equal(matchingLines(index,'overseas',region).length,count);
  }
  assert.equal(index.byFoal.get(624).member.branch.id, 'shiraoki');
  assert.equal(index.byFoal.get(624).line.id, 'florries-cup');
});

test('family search finds aliases, native names and ancestors including half-width kana', () => {
  for (const [text,key] of [['牛柳','salomina'],['ｻﾘｰﾁｪ','salomina'],['ＭＩＥＳＱＵＥ','atab'],
     ['Southern Stars','stacelita'],['胜多利大','stacelita'],['領銜','mowen'],['领衔','mowen'],
     ['大震撼','wind-in-her-hair'],['シラオキ','florries-cup'],['小岩井','florries-cup']]) {
    assert(matchingLines(index,'all','',text).some(f=>f.id === key),text);
  }
  assert.equal(matchingLines(index,'overseas','法国','牛柳').length,0);
  assert.deepEqual(matchingLines(index,'shared').map(t=>t.branches.flatMap(b=>b.members).length),[9,5,2]);
});

test('the family and the profile share a path, preserving abbreviated old pedigrees and live fields', () => {
  const changed = horses.map(h => h.id === 6 ? {...h, name:'新登记名', hkjc_name_zh:'', major_win:'新胜鞍', earnings_netkeiba:123} : h);
  const live = mareIndex(catalogue,changed);
  assert.equal(live.byFoal.get(6).member.name,'新登记名');
  assert.equal(live.byFoal.get(6).member.horse.earnings_netkeiba,123);
  assert.equal(live.byFamily.get('atab').representatives.find(n=>n.foalId===6).performance,'新胜鞍');
  for (const i of [142,200,477,478]) {
    const entry = index.byFoal.get(i);
    assert.equal(entry.member.completeToAnchor,false);
    assert.match(profileLine(entry), /…/);
    assert.doesNotMatch(maternalPath(entry.member), /第\s*\d+\s*代/);
  }
  assert.match(maternalPath(index.byFoal.get(6).member),/S4×M4/);
  for (const entry of index.byFoal.values()) {
    const card = profileLine(entry);
    assert.doesNotMatch(card, /mare-crosses|mare-branch/);
    assert.match(card, /class="mare-path"/);
    assert.ok(card.includes('mare=' + entry.line.id));
    assert.ok(card.includes('查看这个家族的 ' + entry.line.members.length + ' 匹产驹'));
  }
  assert.match(maternalPath(index.byFoal.get(7).member),/Halo/);
  assert.doesNotMatch(profileLine(index.byFoal.get(7)), /Halo|S4×M5/);
  assert.match(profileLine(index.byFoal.get(702)),/エアグルーヴ/);
  assert.equal(index.byFoal.get(26).member.name,'活快美韵');
  assert.equal(index.byFoal.get(45).member.name,'星象古盘');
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
