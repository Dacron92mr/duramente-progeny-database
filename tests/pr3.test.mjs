import test from 'node:test';import assert from 'node:assert/strict';
import {majorWinLabel,raceLabel} from '../src/racing-ui.mjs';
import {renderNotableSiblings} from '../src/horse-profile.mjs';
import {notableRelatives} from '../src/horse-drawer.mjs';
import {siblingChampions} from '../src/sibling-champions.mjs';
import fs from 'node:fs';

test('class levels use compact labels and retain unrelated race parentheses',()=>{
 for(const level of ['1勝クラス','2勝クラス','3勝クラス','L','OP']){
  const s=majorWinLabel(`古都S(${level})`);assert.match(s,/grade-pill/);assert(!s.includes(`(${level})`));
 }
 assert.match(raceLabel('天皇賞(春)(GI)'),/天皇賞\(春\)/);
 assert.match(raceLabel('富士S(GII)'),/>G2<\/span>/);
 assert.doesNotMatch(majorWinLabel('条件不明'),/grade-pill/);
});
test('Icon Taylor JBC annotation is specific to verified horse/race',()=>{
 assert.match(majorWinLabel('JBCレディスクラシック',{id:8}),/Jpn1/);
 assert.doesNotMatch(majorWinLabel('JBCレディスクラシック',{id:99}),/grade-pill/);
});
const readData = name => JSON.parse(fs.readFileSync(new URL(`../data/${name}.json`, import.meta.url)));
const cat = readData('notable_siblings');
const horses = readData('horses');
const horse = id => horses.find(h => h.id === id);
const relatives = id => notableRelatives(horse(id), cat, horses);

test('Melody Lane is a sourced notable sibling, not an invented black-type winner',()=>{
 const [melody]=cat.dams['2008110046'];
 const html=renderNotableSiblings([melody]);
 assert.match(html,/其他知名同母马/);
 assert.match(html,/sibling-card/);
 assert.match(html,/Melody Lane/);
 assert.doesNotMatch(html,/sibling-grade|成绩分类/);
 for (const url of [melody.identity_source, melody.performance_source, melody.story_source]) {
  assert(html.includes(url));
 }
});

test('curated mothers, full siblings and aunts have distinct identities and traceable sources', () => {
  const black = readData('black_type_siblings');
  for (const [id, name, role, evidence] of [
    [84, 'シーブリーズライフ', '同母姐姐', /Circle of Life.*2021.*最优秀两岁牝马.*舅父/],
    [58, 'アスコルティ', '同母姐姐', /百塔意城.*阪神两岁牝马锦标.*维多利亚一哩赛/],
    [88, 'ラッドルチェンド', '同母姐姐', /Raddolcendo[\s\S]*三重协奏.*三夺 G3/],
    [340, 'プリーミー', '全兄', /12 月 27 日.*早产.*川崎.*7 战全胜/],
    [2, 'ソウルスターリング', '姨母', /触动心弦.*Soul Stirring[\s\S]*サザンスターズ.*2016.*2017/],
  ]) {
    const entry = relatives(id).find(s => s.name === name);
    assert.equal(entry.role, role);
    const card = renderNotableSiblings([entry]);
    assert.match(card, evidence);
    assert.match(card, id === 2 ? /<h4>其他知名近亲/ : /<h4>其他知名同母马/);
    for (const url of [entry.identity_source, entry.performance_source, entry.story_source]) {
      assert.equal(new URL(url).protocol, 'https:');
      assert(card.includes(url.replaceAll('&', '&amp;')));
    }
    assert(!black.dams[horse(id).dam_netkeiba_id]?.some(s => s.netkeiba_id === entry.netkeiba_id));
  }
  assert.match(renderNotableSiblings([...relatives(1), ...relatives(2)]), /其他知名近亲/);
  assert(!siblingChampions(horse(2), black).some(s => s.name === 'ソウルスターリング'));
});

test('local kin links require the right horse and dam, and never show a self link', () => {
  const [brother] = relatives(340);
  assert.equal(brother.localId, 299);
  assert.equal(brother.netkeiba_id, horse(299).netkeiba_id);
  assert.match(renderNotableSiblings([brother]), /data-related-horse="299">プリーミー/);
  assert.deepEqual(relatives(299), []);
  const dam = horse(340).dam_netkeiba_id;
  const stale = {dams:{[dam]:[{...brother, localId:83}]}};
  assert.deepEqual(notableRelatives(horse(340), stale, horses), []);
  for (const [id, targets] of [[58, [83]], [88, [184, 187]]]) {
    const [sister] = relatives(id);
    assert.deepEqual(sister.offspring.map(h => h.localId), targets);
    for (const target of targets) {
      assert.equal(horse(target).dam_netkeiba_id, sister.netkeiba_id);
      assert(renderNotableSiblings([sister]).includes(`data-related-horse="${target}">#${target} ${horse(target).name}`));
    }
    const wrong = {dams:{[horse(id).dam_netkeiba_id]:[{...sister, offspring_ids:[299]}]}};
    assert.deepEqual(notableRelatives(horse(id), wrong, horses)[0].offspring, []);
  }
});
