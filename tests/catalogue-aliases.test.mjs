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
    ['ﾎﾟｹｯﾄﾛｹｯﾄ', 591], ['ﾃﾞｨｱｿﾆｯｸ', 709], ['ソルテ', 677], ['ドゥラメンタ', 677],
    ['コンセちゃん', 675], ['ドゥラ子', 617], ['ソクちゃま', 305],
    ['ルージュお嬢様', 689], ['ティアちゃん', 24], ['冠军战衣', 47], ['冠軍戰衣', 47],
  ]) {
    const list = filterAndSortHorses(horses, new URLSearchParams({q:term}));
    assert.ok(list.some(h => h.id === id), term);
    const result = commandResults(term, index).find(item => item.horse === id);
    assert.equal(result?.label, horses.find(h => h.id === id).name, term);
  }
});
