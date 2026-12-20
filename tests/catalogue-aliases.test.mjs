import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {filterAndSortHorses} from '../src/filtering.mjs';
import {commandIndex, commandResults} from '../src/command-palette.mjs';

const horses = JSON.parse(readFileSync(new URL('../data/horses.json', import.meta.url)));
const index = commandIndex(horses);

test('Both catalogue searches normalize width, Japanese kana and case', () => {
  for (const [term, id] of [
    ['アイコンＴ', 8], ['ｱｲｺﾝt', 8], ['ｉＣｏｎ ＴＡＩＬＯＲ', 8],
    ['ｶｰﾃﾝｺｰﾙ', 139], ['ﾎﾟｹｯﾄﾛｹｯﾄ', 591], ['ﾃﾞｨｱｿﾆｯｸ', 709], ['ソルテ', 677], ['ドゥラメンタ', 677],
    ['コンセちゃん', 675], ['ドゥラ子', 617], ['ソクちゃま', 305],
    ['ルージュお嬢様', 689], ['ティアちゃん', 24], ['冠军战衣', 47], ['冠軍戰衣', 47], ['早产', 299],
  ]) {
    const list = filterAndSortHorses(horses, new URLSearchParams({q:term}));
    assert.ok(list.some(h => h.id === id), term);
    const result = commandResults(term, index).find(item => item.horse === id);
    assert.equal(result?.label, horses.find(h => h.id === id).name, term);
  }
});

test('all curated nicknames find the registered horse, including substrings and short exact matches', () => {
  const names=JSON.parse(readFileSync(new URL('../scripts/search_aliases.json',import.meta.url)));
  assert.equal(Object.keys(names).length,65);
  assert.equal(Object.values(names).flat().length,113);
  const top=term=>[
    filterAndSortHorses(horses,new URLSearchParams({q:term}))[0]?.name,
    commandResults(term,index)[0]?.label,
  ];
  for(const [name,words] of Object.entries(names)) for(const word of words) {
    assert.deepEqual(top(word),[name,name],word);
  }
  for(const [term,name] of [['放马','サウンドビバーチェ'],['金闪','アロヒアリイ'],['螃','エネルジコ'],
     ['ＩＫｕＮ','アイコンテーラー'],['问１０','アスクシュタイン'],['ﾄﾙﾎﾙﾀﾞ','タイトルホルダー'],
     ['ｔｌｅｈｏｌ','タイトルホルダー'],['冠军战','マリアイリダータ']]) {
    assert.deepEqual(top(term),[name,name],term);
  }
});
