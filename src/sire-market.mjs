import { escapeHtml, formatNumber } from './format.mjs';
import { icon } from './icons.mjs';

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
    grid:{left:4,right:8,top:55,bottom:8,containLabel:true},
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

function sourceLink(url,label) {
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer" data-link-purpose="source">${escapeHtml(label)} ${icon('external')}</a>`;
}

export function marketRecords(market) {
  const links = market.sources;
  const headings = ['配种年','配种母马','次年产驹','血统登记','社台实际配种种牡马','社台配种总数','全国实际配种种牡马','全国配种总数','当季出处'];
  const tableRows = market.rows.map(r=>`<tr><th scope="row">${r.year}</th>
    ${[r.mares_covered,r.foals,r.registered_foals,r.shadai.active_stallions,r.shadai.total_coverings,r.japan.active_stallions,r.japan.total_coverings].map(v=>`<td>${formatNumber(v)}</td>`).join('')}
    <td>${sourceLink(r.jairs_source,'JAIRS')} · ${sourceLink(r.shadai_source,r.shadai_source_label)}</td></tr>`).join('');
  return `<details class="market-records"><summary>历年配种、产驹与登记</summary>
    <div class="market-table-scroll" tabindex="0" role="region" aria-label="历年配种资料，可横向滚动"><table><thead><tr>
      ${headings.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table></div>
    <p>${sourceLink(links.jbis,'JBIS 世代记录')} · ${sourceLink(links.netkeiba,'netkeiba 配种履历')} · ${sourceLink(links.shadai_2018_roster,'社台当季名录（重刊）')}</p>
    <p>${escapeHtml(market.source)}</p><p>${escapeHtml(market.source_note_2018)} ${sourceLink(links.jairs_2018_table,'JAIRS 逐匹原表')} · ${sourceLink(links.jrha_2018,'JRHA 当季记录')}</p>
  </details>`;
}
