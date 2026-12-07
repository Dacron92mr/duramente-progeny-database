import assert from 'node:assert/strict';
import test from 'node:test';
import { chartMaterials } from '../src/chart-materials.mjs';

const theme = {dark:true,text:'#fff',muted:'#aaa',line:'rgba(255,255,255,.08)',surface:'rgba(42,42,48,.86)'};
test('chart surfaces preserve observations and inverse axes; highlight and motion follow preferences',()=>{
  const points=[1,null,3];
  const rank={xAxis:{type:'category'},yAxis:{type:'value',inverse:true},color:['#C42B45'],series:[{type:'line',data:points}]};
  const graph=chartMaterials(rank,theme,false), line=graph.series[0];
  assert.equal(graph.yAxis[0].inverse,true);
  assert.equal(line.data,points); assert.equal(line.connectNulls,false);
  assert.equal(line.lineStyle.color,'#F46B82'); assert(line.smooth>0); assert.equal(line.areaStyle.color.type,'linear');
  assert.equal(graph.tooltip.className,'library-chart-tooltip'); assert.equal(line.emphasis.focus,'series'); assert.equal(line.blur.itemStyle.opacity,.3);
  assert.equal(line.universalTransition,true);
  const quiet=chartMaterials(rank,theme,true); assert.equal(quiet.animation,false); assert.equal(quiet.series[0].universalTransition,false); assert.equal(quiet.tooltip.transitionDuration,0);
});
test('horizontal bars keep per-item hues and the original drilldown record',()=>{
  const raw={foals:7}; const datum={name:'A',value:[7,0],raw,itemStyle:{color:'#8468CA'}};
  const result=chartMaterials({xAxis:{type:'value'},yAxis:{type:'category'},series:[{type:'bar',data:[datum]}]},theme,false);
  const bar=result.series[0];
  assert.deepEqual(bar.itemStyle.borderRadius,[0,9,9,0]); assert.equal(bar.data[0].itemStyle.color.colorStops[1].color,'rgba(132,104,202,1)');
  assert.equal(bar.data[0].raw,raw); assert.equal(datum.itemStyle.color,'#8468CA'); assert.equal(bar.label.position,'right');
});

test('a year without overseas wins keeps the exposed ends of its stacked bar rounded', () => {
  const segment = (value, borderRadius) => ({value, itemStyle: {color:'#2E9E7A', borderRadius}});
  const input = {series:[
    {type:'bar', stack:'wins', data:[segment(12,[0,0,4,4])]},
    {type:'bar', stack:'wins', data:[segment(8,[4,4,0,0])]},
    {type:'bar', stack:'wins', data:[segment(0,0)]},
  ]};
  const {series} = chartMaterials(input, theme, false);
  assert.deepEqual(series[0].data[0].itemStyle.borderRadius,[0,0,9,9]);
  assert.deepEqual(series[1].data[0].itemStyle.borderRadius,[9,9,0,0]);
});

test('side-by-side bars use a single label policy even after theming', () => {
  const bars = [{name:'牡',value:20},{name:'牝',value:21}].map(({name,value}) => ({
    name, type:'bar', data:[value], label:{show:true},
  }));
  const input = {yAxis:{type:'category'},series:bars,tooltip:{trigger:'axis'}};
  const rendered = chartMaterials(input,theme,false);
  assert(rendered.series.every(bar=>bar.label.show === false));
  assert.equal(rendered.tooltip.trigger,'axis');
  assert.deepEqual(rendered.series.map(s=>s.data),[[20],[21]]);
});

test('reference line labels keep the metric and sit above the bars after axis rotation',()=>{
  for(const [axis,inverse,expected] of [['xAxis',true,'start'],['xAxis',false,'end'],['yAxis',false,'insideStartTop']]){
    const vertical=axis==='xAxis';
    const label=vertical?'全库均值 62.0%':'基准 1.00';
    const markLine={label:{formatter:label},data:[{[axis]:vertical?62:1}]};
    const input={xAxis:{type:vertical?'value':'category'},yAxis:{type:vertical?'category':'value',inverse},
      series:[{type:vertical?'bar':'line',data:[20,66],markLine}]};
    const mark=chartMaterials(input,theme,false).series[0].markLine;
    assert.equal(mark.label.show,true);
    assert.equal(mark.label.position,expected);
    assert.equal(mark.label.formatter,label);
    assert.equal(mark.lineStyle.type,'dashed');
  }
});
