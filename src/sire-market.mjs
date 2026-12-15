import { formatNumber } from './format.mjs';

const comparisons = [['shadai','社台 SS 平均'], ['japan','全日本平均']];
const modes = [['excluding','不含ドゥラメンテ均值'], ['including','含ドゥラメンテ均值']];

export function marketSwitch() {
  return `<library-segments class="exhibit-choices market-switch" aria-label="配种规模的平均基准" role="group">
    ${modes.map(([mode,label]) => `<button type="button" data-market-mode="${mode}" aria-pressed="${mode === 'excluding'}">${label}</button>`).join('')}
  </library-segments>`;
}

export function coveringScaleOption(rows, mode, colors) {
  const key = mode === 'including' ? 'avg_including' : 'avg_excluding';
  const series = [
    {name:'ドゥラメンテ', data:rows.map(row=>row.mares_covered)},
    ...comparisons.map(([scope,name])=>({name, data:rows.map(row=>row[scope][key])})),
  ];
  return {
    research:true,
    color:[colors.duramente,colors.blue,colors.green],
    legend:{top:0, left:'center', itemWidth:14,itemHeight:8,itemGap:12,textStyle:{fontSize:11}},
    // Keep room for a second legend line above the axis unit on narrow phones.
    grid:{left:4,right:8,top:72,bottom:8,containLabel:true},
    xAxis:{type:'category',data:rows.map(row=>row.year),axisLabel:{interval:0,fontSize:11}},
    yAxis:{type:'value',min:0,name:'匹',splitNumber:4},
    series:series.map((item,index)=>({...item,type:'line',symbol:'circle',
      label:{show:true,position:index === 1 ? 'bottom' : 'top',distance:5,fontSize:11,formatter:p=>index?p.value.toFixed(2):String(p.value)},
      labelLayout:{hideOverlap:true}})),
    tooltip:{trigger:'axis', formatter(items) {
      const row = rows[items[0].dataIndex];
      const details = [`<strong>${row.year} 年配种季</strong>`, `ドゥラメンテ · ${row.mares_covered} 匹`, `次年产驹 ${row.foals} 匹 · 血统登记 ${row.registered_foals} 匹`];
      for (const [scope,label] of comparisons) {
        const sample = row[scope];
        const n = sample.active_stallions - Number(mode === 'excluding');
        details.push(`${label} · ${sample[key].toFixed(2)} 匹（${n} 匹种牡马）`);
      }
      return details.join('<br>');
    }},
  };
}

export function studFeeOption(rows, colors) {
  const fees = [
    {name:'ドゥラメンテ', key:'stud_fee'},
    {name:'社台其他种牡马平均', key:'shadai_avg_stud_fee'},
  ];
  return {
    research:true,
    color:[colors.duramente,colors.gold],
    legend:{top:0, left:'center', itemWidth:14, itemHeight:8, itemGap:12, textStyle:{fontSize:11}},
    grid:{left:4, right:8, top:72, bottom:8, containLabel:true},
    xAxis:{type:'category', data:rows.map(row=>row.year), axisLabel:{interval:0,fontSize:11}},
    yAxis:{type:'value', min:0, name:'万日元', splitNumber:4},
    series:fees.map(({name,key}, index)=>({
      name, type:'line',
      label:{show:true, distance:5, fontSize:11},
      data:rows.map(row=>{
        const higher = row.stud_fee >= row.shadai_avg_stud_fee ? 0 : 1;
        return {value:row[key], label:{position:index===higher ? 'top' : 'bottom'}};
      }),
    })),
    tooltip:{trigger:'axis', formatter(items) {
      const row = rows[items[0].dataIndex];
      return `${row.year} 年公开配种费<br>ドゥラメンテ · ${formatNumber(row.stud_fee)} 万日元<br>社台其他种牡马平均 · ${formatNumber(row.shadai_avg_stud_fee)} 万日元（${row.public_fee_peer_stallions} 匹）`;
    }},
  };
}
