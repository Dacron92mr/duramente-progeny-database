/* Purpose-specific views for the first six analytical chart redesigns. */
(function (root) {
  'use strict';
  // Rendering dependencies are supplied by the application, never ambient globals.
  let escapeHtml, money, formatNumber, prize, formatRate, chartThemeColors, cropColor,
    chartViewportWidth, renderChart, openHorse, navigateToProgeny, applyBroodmareSireFilter,
    fetchStaticData, COLORS;
  function configure(dependencies) {
    ({ escapeHtml, money, formatNumber, prize, formatRate, chartThemeColors, cropColor,
      chartViewportWidth, renderChart, openHorse, navigateToProgeny, applyBroodmareSireFilter,
      fetchStaticData, COLORS } = dependencies);
  }
  const quantile = (sorted, p) => {
    if (!sorted.length) return null;
    const at = (sorted.length - 1) * p, low = Math.floor(at);
    return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
  };
  function distribution(horses) {
    const valid = horses.filter(h => {
      const amount = h.earnings_netkeiba ?? h.earnings_jbis;
      return amount != null && Number.isFinite(Number(amount)) && Number(amount) >= 0;
    });
    const values = valid.map(h => Number(h.earnings_netkeiba ?? h.earnings_jbis)).sort((a,b) => a-b);
    if (!values.length) return { horses: [], box: null, total: 0, missing: horses.length };
    const q1 = quantile(values, .25), median = quantile(values, .5), q3 = quantile(values, .75);
    const spread = (q3-q1) * 1.5;
    const inside = values.filter(v => v >= q1-spread && v <= q3+spread);
    return { horses: valid, box: [inside[0],q1,median,q3,inside.at(-1)],
      total: values.reduce((a,b)=>a+b,0), missing: horses.length-valid.length };
  }
  function wilson(hits, total) {
    if (!total) return null;
    const p=hits/total, z=1.959963984540054, d=1+z*z/total;
    const center=(p+z*z/(2*total))/d;
    const half=z*Math.sqrt(p*(1-p)/total+z*z/(4*total*total))/d;
    return [Math.max(0,center-half)*100,Math.min(1,center+half)*100];
  }
  function card(id, height) {
    const node=document.getElementById(id);
    if (!node) return;
    node.style.height=`${height}px`;
    node.closest('.chart-card')?.classList.add('research-chart');
  }
  // Custom segments use data coordinates: they retain position on resize/zoom.
  function segment(color, cap=false) {
    return (params, api) => {
      const a=api.coord([api.value(0),api.value(2)]), b=api.coord([api.value(1),api.value(2)]);
      const children=[{type:'line',shape:{x1:a[0],y1:a[1],x2:b[0],y2:b[1]},style:{stroke:color,lineWidth:2,opacity:.65}}];
      if(cap) for(const pt of [a,b]) children.push({type:'line',shape:{x1:pt[0],y1:pt[1]-4,x2:pt[0],y2:pt[1]+4},style:{stroke:color,lineWidth:1.5}});
      return {type:'group',children};
    };
  }
  const categories = labels => ({type:'category',data:labels,inverse:true,axisLine:{show:false},axisTick:{show:false},axisLabel:{color:chartThemeColors().text,fontSize:12}});
  function earnings(crops, horses) {
    const id='sireCropEarningsChart'; card(id,430);
    const rows=crops.map(c=>({crop:c.label,...distribution(horses.filter(h=>String(h.birth_year)===String(c.label)))}));
    const node=document.getElementById(id);
    let summary=node.previousElementSibling;
    if(!summary?.classList.contains('distribution-summary')) {
      summary=document.createElement('div');summary.className='distribution-summary';node.before(summary);
    }
    summary.innerHTML=rows.map(r=>`<div><span>${escapeHtml(r.crop)} · ${r.horses.length}匹</span><strong>${money(r.box?.[2])}</strong><small>中位数 · 总计 ${formatNumber(r.total/10000,1)}亿${r.missing ? ` · 缺失 ${r.missing}匹` : ''}</small></div>`).join('');
    // log1p includes genuine zero earnings; both boxes and dots use the same transform.
    const transform=v=>Math.log10(1+v);
    const dots=rows.flatMap((r,i)=>r.horses.map(h=>({name:h.name,value:[transform(Number(h.earnings_netkeiba??h.earnings_jbis)),i],raw:h,
      symbolOffset:[0,((Number(h.id)*37)%19)-9],itemStyle:{color:cropColor(r.crop)}})));
    renderChart(id,{ research:true, animation:false,
      grid:{left:52,right:24,top:30,bottom:52,containLabel:true},
      xAxis:{type:'value',name:'奖金（万日元 · log10(1+奖金)）',nameLocation:'middle',nameGap:32,min:0,max:Math.max(...dots.map(d=>d.value[0]))*1.06,
        interval:1,axisLabel:{formatter:v=>formatNumber(Math.pow(10,v)-1,0)}},
      yAxis:categories(rows.map(r=>`${r.crop}年`)),
      tooltip:{trigger:'item',formatter:p=>p.seriesType==='scatter'
        ? `${escapeHtml(p.data.raw.name)}<br>${prize(p.data.raw)}<br>点选查看产驹`
        : `${rows[p.dataIndex].crop}年 · ${rows[p.dataIndex].horses.length}匹<br>中位数 ${money(rows[p.dataIndex].box[2])}<br>中间50% ${money(rows[p.dataIndex].box[1])} – ${money(rows[p.dataIndex].box[3])}`},
      series:[{name:'较高奖金产驹',type:'scatter',symbolSize:5,data:dots.filter(d=>Number(d.raw.earnings_netkeiba??d.raw.earnings_jbis)>rows[d.value[1]].box[4]),itemStyle:{opacity:.55},z:3},
        {name:'中间50%与中位数',type:'boxplot',layout:'horizontal',boxWidth:[16,26],z:1,
          data:rows.map(r=>({value:r.box?.map(transform),itemStyle:{color:root.DuramenteColors.tint(cropColor(r.crop),.88),borderColor:cropColor(r.crop),borderWidth:2}}))}]
    })?.on('click',p=>{if(p.data?.raw?.id)openHorse(p.data.raw.id);});
  }
  function achievement(crops) {
    const grades=[['G1','g1_horses'],['G2','g2_horses'],['G3','g3_horses']];
    card('sireAchievementStepChart',320);
    renderChart('sireAchievementStepChart',{research:true,
      legend:{top:0},grid:{left:16,right:24,top:45,bottom:35,containLabel:true},
      xAxis:{type:'value',name:'匹',minInterval:1},yAxis:categories(crops.map(c=>c.label+'年')),
      tooltip:{trigger:'axis',axisPointer:{type:'shadow'},formatter:items=>items.map(p=>`${p.marker}${p.seriesName}：${p.value} 匹`).join('<br>')},
      series:grades.map(([grade,key])=>({name:grade,type:'bar',stack:'grade',barMaxWidth:26,itemStyle:{color:root.DuramenteColors.grades[grade]},data:crops.map(c=>c[key]||0),label:{show:true,formatter:p=>p.value||''}}))
    })?.on('click',p=>navigateToProgeny({year:crops[p.dataIndex].label,achievement:p.seriesName}));
  }
  function milestones(events) {
    const rows=[...events].filter(r=>r.race_date).sort((a,b)=>a.race_date.localeCompare(b.race_date));
    const horses=[...new Set(rows.map(r=>r.horse))];
    card('gradedWinsTimelineChart',Math.max(420,horses.length*34+100));
    const gradeColors=root.DuramenteColors.research.grades;
    renderChart('gradedWinsTimelineChart',{research:true,
      legend:{top:0,data:['G1','G2','G3']},
      grid:{left:12,right:24,top:88,bottom:24,containLabel:true},
      xAxis:{type:'time',position:'top',axisLabel:{formatter:chartViewportWidth()<520?'{yy}年':'{yyyy}',hideOverlap:true},splitNumber:chartViewportWidth()<520?3:6,splitLine:{show:true,lineStyle:{type:'dashed'}},min:Date.UTC(Number(rows[0]?.race_date.slice(0,4)||2020),0,1),max:Date.UTC(Number(rows.at(-1)?.race_date.slice(0,4)||2026)+1,0,1)},yAxis:categories(horses),
      tooltip:{trigger:'item',formatter:p=>`${escapeHtml(p.data.raw.horse)}<br>${p.data.raw.race_date} · ${p.data.raw.grade_group}<br>${escapeHtml(p.data.raw.race_name)}<br>点选查看赛事`},
      series:['G1','G2','G3'].map(grade=>({name:grade,type:'scatter',symbol:grade==='G1'?'diamond':'circle',symbolSize:grade==='G1'?14:10,
        itemStyle:{color:gradeColors[grade],borderWidth:1,borderColor:chartThemeColors().surface},
        data:rows.filter(r=>r.grade_group===grade).map(r=>({value:[Date.parse(r.race_date.replaceAll('/','-')+'T12:00:00Z'),horses.indexOf(r.horse)],raw:r}))}))
    })?.on('click',p=>{
      const url=p.data?.raw?.race_url;
      if(/^https:\/\/db\.netkeiba\.com\/race\/\d+\/$/.test(url||'')) window.open(url,'_blank','noopener,noreferrer');
    });
  }
  function efficiency(rows, baseline) {
    card('bmsSireEfficiencyChart',Math.max(380,rows.length*35+95));
    const data=rows.map(r=>({value:r.winner_foal_rate*100,raw:r,name:r.label}));
    const intervals=rows.map((r,i)=>[...wilson(r.winners,r.foals),i]);
    const theme=chartThemeColors();
    renderChart('bmsSireEfficiencyChart',{research:true,
      grid:{left:12,right:94,top:30,bottom:42,containLabel:true},
      xAxis:{type:'value',min:0,max:100,name:'胜马率',axisLabel:{formatter:'{value}%'}},yAxis:categories(rows.map(r=>r.label)),
      tooltip:{trigger:'item',formatter:p=>{const r=p.data.raw;if(!r)return '';const ci=wilson(r.winners,r.foals);return `${escapeHtml(r.label)}<br>${formatRate(r.winner_foal_rate)}（${r.winners}/${r.foals}）<br>95% Wilson区间 ${ci[0].toFixed(1)}–${ci[1].toFixed(1)}%<br>区间用于探索性比较，不表示因果关系。`;}},
      series:[{type:'bar',barMaxWidth:16,itemStyle:{color:COLORS.duramente},data,
          label:{show:true,position:'right',distance:10,color:theme.text,backgroundColor:theme.surface,padding:[2,3],formatter:p=>`${p.data.raw.winners}/${p.data.raw.foals}`},
          markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{color:COLORS.muted,type:'dashed'},data:[{xAxis:baseline*100}]}}]
    })?.on('click',p=>{if(p.data?.raw)applyBroodmareSireFilter(p.data.raw.label);});
  }
  function clubs(first, second, metrics) {
    card('clubComparisonChart',400);
    const value=(s,key)=>s.foals ? s[key]/s.foals*100 : null;
    const pairs=metrics.map((m,i)=>[value(first,m.key),value(second,m.key),i]).filter(d=>d[0]!=null&&d[1]!=null);
    renderChart('clubComparisonChart',{research:true,
      legend:{top:0,data:[first.owner,second.owner]},grid:{left:10,right:68,top:66,bottom:38,containLabel:true},
      xAxis:{type:'value',min:0,max:100,axisLabel:{formatter:'{value}%'}},yAxis:categories(metrics.map(m=>m.label)),
      tooltip:{trigger:'item',formatter:p=>{const m=metrics[p.dataIndex];return `${m.label}<br>${escapeHtml(first.owner)}：${first[m.key]}/${first.foals}<br>${escapeHtml(second.owner)}：${second[m.key]}/${second.foals}<br>A − B：${(value(first,m.key)-value(second,m.key)).toFixed(1)} 个百分点`;}},
      series:[first,second].map((s,j)=>({name:s.owner,type:'bar',barMaxWidth:18,itemStyle:{color:j?COLORS.teal:COLORS.duramente},data:metrics.map(m=>value(s,m.key))}))
    });
  }
  function racecourses(rows, minStarts, target) {
    const node = document.getElementById(target);
    if (!node) return;
    const courses = rows.filter(row => row.starts >= minStarts);
    const metrics = [
      {key:'starts', label:'出赛', unit:'场', value:row => row.starts},
      {key:'wins', label:'胜场', unit:'胜', value:row => row.wins_starts},
      {key:'winRate', label:'胜率', hits:row => row.wins_starts},
      {key:'top3Rate', label:'前三率', hits:row => row.top3},
    ];
    const panel = node.closest('.course-comparison');
    const controls = panel.querySelector('.course-ranking-options');
    const owner = node.closest('#racecourseDynamic');
    const selected = owner?.dataset.rankMetric || 'starts';
    controls.innerHTML = metrics.map(({key,label}) =>
      `<button type="button" data-rank-metric="${key}" aria-pressed="${key === selected}">${label}</button>`
    ).join('');
    node.innerHTML = `<p class="ranking-caption">至少 ${minStarts} 次出赛 · ${courses.length} 个赛场 · 条长以组内最高值为准</p><ol class="course-barlist"></ol>`;
    const list = node.querySelector('ol');
    function draw(metric) {
      const value = metric.value || (row => 100 * metric.hits(row) / row.starts);
      const ranked = [...courses].sort((a,b) => value(b)-value(a) || b.starts-a.starts || a.label.localeCompare(b.label,'ja'));
      const max = ranked.length ? value(ranked[0]) : 0;
      list.dataset.metric = metric.key;
      list.setAttribute('aria-label', metric.label + '排行榜');
      list.innerHTML = ranked.map((row,index) => {
        const amount = value(row);
        const number = metric.hits ? amount.toFixed(1)+'%' : formatNumber(amount)+' '+metric.unit;
        const detail = metric.hits ? `<small>${metric.hits(row)} / ${row.starts}</small>` : '';
        const fill = max ? 100 * amount / max : 0;
        return `<li><span class="course-rank" aria-hidden="true">${index+1}</span><span class="course-name">${escapeHtml(row.label)}</span>
          <span class="course-track" aria-hidden="true"><i style="width:${fill}%"></i></span><span class="course-value">${number}${detail}</span></li>`;
      }).join('');
      if (owner) owner.dataset.rankMetric = metric.key;
      for (const button of controls.children) button.setAttribute('aria-pressed',String(button.dataset.rankMetric === metric.key));
    }
    controls.onclick = event => {
      const button = event.target.closest('button[data-rank-metric]');
      if (button) draw(metrics.find(m => m.key === button.dataset.rankMetric));
    };
    draw(metrics.find(m => m.key === selected) || metrics[0]);
  }
  async function horsePhoto(horse, container) {
    const {mountHorsePhoto} = await import('./src/horse-photo.mjs');
    return mountHorsePhoto(horse, container, fetchStaticData);
  }
  function openDatum(id,p) {
    if(id==='sireCropEarningsChart'&&p.data?.raw?.id)openHorse(p.data.raw.id);
    if(id==='sireAchievementStepChart'&&p.data?.crop)navigateToProgeny({year:p.data.crop});
    if(id==='bmsSireEfficiencyChart'&&p.data?.raw)applyBroodmareSireFilter(p.data.raw.label);
    if(id==='gradedWinsTimelineChart') {
      const url=p.data?.raw?.race_url;
      if(/^https:\/\/db\.netkeiba\.com\/race\/\d+\/$/.test(url||''))window.open(url,'_blank','noopener,noreferrer');
    }
  }
  const api={configure,openDatum,quantile,distribution,wilson,earnings,achievement,milestones,efficiency,clubs,racecourses,horsePhoto};
  root.DuramenteAnalysis=api;
  if(typeof module!=='undefined')module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
