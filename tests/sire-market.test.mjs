import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { coveringScaleOption, studFeeOption } from '../src/sire-market.mjs';

const market = JSON.parse(readFileSync(new URL('../data/analytics/sire_market.json', import.meta.url)));

test('market coverage, foals and registrations match the final individual records',()=>{
  assert.deepEqual(market.rows.map(r=>[r.mares_covered,r.foals,r.registered_foals]),[
    [284,191,189],[294,203,201],[184,122,122],[178,120,118],[131,96,95],
  ]);
  for (const field of ['mares_covered','foals','registered_foals']) {
    assert.equal(market.rows.reduce((total,row)=>total+row[field],0),market.summary['total_'+field]);
  }
  assert.equal(market.summary.max_mares_covered,294);
});

test('market averages exclude zero-cover stallions and subtract the individual row from the same report',()=>{
  assert.deepEqual(market.rows.map(r=>[r.shadai.active_stallions,r.shadai.total_coverings,r.japan.active_stallions,r.japan.total_coverings]),[
    [30,4104,245,11056],[29,4118,236,11433],[28,4079,241,11585],[30,4029,264,11766],[30,3932,254,11876],
  ]);
  for (const row of market.rows) for(const scope of ['shadai','japan']) {
    const sample=row[scope];
    assert.equal(sample.avg_including,Number((sample.total_coverings/sample.active_stallions).toFixed(2)));
    assert.equal(sample.avg_excluding,Number(((sample.total_coverings-sample.duramente_in_report)/(sample.active_stallions-1)).toFixed(2)));
  }
  for(const scope of ['shadai','japan']) assert.equal(market.rows[1][scope].duramente_in_report,290);
});

test('switching the benchmark changes both comparison series without changing the individual series',()=>{
  const options = ['excluding','including'].map(mode=>coveringScaleOption(market.rows,mode,{}));
  assert.deepEqual(options.map(o=>o.series.map(s=>s.data[1])),[[294,136.71,47.42],[294,142,48.44]]);
  assert.match(options[0].tooltip.formatter([{dataIndex:1}]),/47\.42 匹（235 匹种牡马）/);
  assert.match(options[1].tooltip.formatter([{dataIndex:1}]),/142\.00 匹（29 匹种牡马）/);
});

test('annual public fees and peer averages keep their own values and put the larger label above the lines',()=>{
  const option = studFeeOption(market.rows, {});
  assert.deepEqual(option.series.map(s=>s.data.map(d=>d.value)), [
    [400,400,600,700,1000],[371,451,470,400,404],
  ]);
  for (const [i,row] of market.rows.entries()) {
    assert.deepEqual(option.series.map(s=>s.data[i].label.position),
      row.stud_fee >= row.shadai_avg_stud_fee ? ['top','bottom'] : ['bottom','top']);
  }
  assert.match(option.tooltip.formatter([{dataIndex:1}]), /2018 年公开配种费.*451 万日元/);
});
