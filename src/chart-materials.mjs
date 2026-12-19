const palette = ['#C42B45', '#3B74B8', '#2E9E7A', '#6D5BD0', '#E08E36', '#D14363'];
const compactNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const array = value => !value ? [] : Array.isArray(value) ? value : [value];

function activeColor(value, dark) {
  if (typeof value !== 'string') return value;
  if (/^#(?:c42b45|f46b82)$/i.test(value)) return dark ? '#F46B82' : '#C42B45';
  return value;
}
function fade(color, alpha) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  const rgb = color.slice(1).match(/../g).map(channel => parseInt(channel,16));
  return `rgba(${rgb.join(',')},${alpha})`;
}
function gradient(color, horizontal = false, area = false) {
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  return {type:'linear', x:0,y:0,x2:horizontal?1:0,y2:horizontal?0:1,
    colorStops: area ? [{offset:0,color:fade(color,.25)},{offset:1,color:fade(color,.012)}] :
      [{offset:0,color:fade(color,horizontal?.72:1)},{offset:1,color:fade(color,horizontal?1:.72)}]};
}
export function chartMaterials(input, theme, reduce) {
  const colors = (input.color?.length ? input.color : palette).map(color => activeColor(color,theme.dark));
  const motion = !reduce && input.animation !== false;
  const axes = values => array(values).map(axis => ({
    ...axis, axisLabel:{...axis.axisLabel,color:theme.muted},nameTextStyle:{...axis.nameTextStyle,color:theme.muted},axisLine:{...axis.axisLine,show:false},axisTick:{...axis.axisTick,show:false},
    splitLine:{...axis.splitLine,show:axis.type==='value' && axis.splitLine?.show!==false,
      lineStyle:{...axis.splitLine?.lineStyle,color:theme.line,type:'dashed',width:1,opacity:.66}},
  }));
  const series = (input.series || []).map((item, index) => {
    const horizontal = array(input.yAxis)[item.yAxisIndex || 0]?.type === 'category';
    const color = activeColor(item.itemStyle?.color || item.lineStyle?.color || colors[index % colors.length],theme.dark);
    const transitions = motion && item.animation !== false;
    const next = {...item, animation:transitions,
      animationDuration:transitions?380:0, animationDurationUpdate:transitions?300:0,
      animationDelay:0, animationDelayUpdate:0, animationEasing:'cubicOut', animationEasingUpdate:'cubicOut',
      universalTransition:transitions && ['bar','line'].includes(item.type),
      emphasis:{focus:'series',...item.emphasis},
      blur:{...item.blur, itemStyle:{opacity:.3,...item.blur?.itemStyle},lineStyle:{opacity:.3,...item.blur?.lineStyle},
        areaStyle:{...item.blur?.areaStyle,opacity:.3},label:{...item.blur?.label,opacity:.3}},
    };
    if (item.markPoint) {
      next.markPoint = { ...item.markPoint,
        itemStyle: { color: theme.text, borderColor: theme.pointBorder, borderWidth: 2, ...item.markPoint.itemStyle },
        label: { color: theme.text, backgroundColor: theme.surface, ...item.markPoint.label },
      };
    }
    if (item.markLine) {
      const mark = item.markLine;
      const vertical = mark.data?.some(point => point.xAxis != null);
      const yAxis = array(input.yAxis)[item.yAxisIndex || 0];
      // For an inverted category axis the start of a vertical mark is at the top.
      const position = vertical ? (yAxis?.inverse ? 'start' : 'end') : 'insideStartTop';
      next.markLine = {...mark,lineStyle:{...mark.lineStyle,type:'dashed',opacity:.75},
        label:{...mark.label,show:true,position,rotate:0,distance:5,color:theme.text,
          backgroundColor:theme.surface,fontSize:10,fontWeight:600,padding:[2,4],borderRadius:4}};
    }
    if (item.type === 'line') {
      next.triggerLineEvent = true;
      next.smooth = .28;
      next.smoothMonotone = horizontal ? 'y' : 'x';
      next.connectNulls = false;
      next.showSymbol = (item.data?.length || 0) <= 12;
      next.symbol = item.symbol || 'circle';
      next.symbolSize = 5;
      next.lineStyle = {...item.lineStyle,width:2.4,color};
      next.itemStyle = {...item.itemStyle,color};
      next.areaStyle = {...item.areaStyle, color:gradient(color,false,true),opacity:1};
    }
    if (item.type === 'bar') {
      next.barMaxWidth = item.stack && item.barWidth ? item.barMaxWidth : Math.min(item.barMaxWidth || 18, 18);
      // Rounded outer ends keep adjacent segments flush in a stacked distribution.
      const lastSegment = !item.stack || !input.series.slice(index+1).some(s => s.stack === item.stack);
      const radius = lastSegment ? (horizontal ? [0,9,9,0] : [9,9,0,0]) : 0;
      next.itemStyle = {...item.itemStyle, borderRadius:radius, color:gradient(color,horizontal)};
      if (item.data?.some(d => d?.itemStyle?.color)) {
        next.data = item.data.map(d => {
          if (!d?.itemStyle?.color) return d;
          // Some years have no overseas wins. Use the outermost non-empty segment.
          const corners = d.itemStyle.borderRadius;
          const outerEnd = item.stack && Array.isArray(corners) ? corners.map(r => r ? 9 : 0) : radius;
          return {...d, itemStyle:{...d.itemStyle, borderRadius:outerEnd,
            color:gradient(activeColor(d.itemStyle.color,theme.dark),horizontal)}};
        });
      }
      const grouped = !item.stack && input.series.some(other => other !== item && other.type === 'bar'
        && !other.stack && (item.xAxisIndex || 0) === (other.xAxisIndex || 0)
        && (item.yAxisIndex || 0) === (other.yAxisIndex || 0));
      if (grouped) {
        next.label = {...item.label,show:false};
      } else if (!item.stack && (horizontal || input.series.length <= 2)) {
        const format = p => {
          const value = Array.isArray(p.value) ? p.value[horizontal?0:1] : p.value;
          return typeof value === 'number' ? compactNumber.format(value) : '';
        };
        next.label = {...item.label, show:true,position:horizontal?'right':'top',distance:5,fontWeight:500,fontSize:11,
          backgroundColor:'transparent',padding:0,formatter:item.label?.formatter || format};
        next.labelLayout = {...item.labelLayout,hideOverlap:true};
      }
    }
    next.label = {...next.label,color:theme.text};
    if (next.endLabel) next.endLabel = {...next.endLabel,color:theme.text};
    return next;
  });
  return {...input, color:colors,animation:motion,stateAnimation:{duration:motion?180:0,easing:'cubicOut'}, animationDuration:motion?380:0, animationDurationUpdate:motion?300:0,
    textStyle:{...input.textStyle,color:theme.text},
    ...(input.geo ? {geo:{...input.geo,itemStyle:{...input.geo.itemStyle,areaColor:theme.dark?'#30323A':'#E8EDF2',borderColor:theme.line}}} : {}),
    ...(input.legend ? {legend:{...input.legend,textStyle:{...input.legend.textStyle,color:theme.text},inactiveColor:theme.muted}} : {}),
    ...(input.visualMap ? {visualMap:{...input.visualMap,textStyle:{...input.visualMap.textStyle,color:theme.muted}}} : {}),
    ...(input.title ? {title:{...input.title,textStyle:{...input.title.textStyle,color:theme.text}}} : {}),
    ...(input.xAxis ? {xAxis:axes(input.xAxis)} : {}), ...(input.yAxis ? {yAxis:axes(input.yAxis)} : {}),
    axisPointer:{...input.axisPointer,triggerEmphasis:false},
    tooltip:{...input.tooltip, confine:true,className:'library-chart-tooltip',borderWidth:1,padding:[8,12],
      backgroundColor:theme.surface,borderColor:theme.line,textStyle:{...input.tooltip?.textStyle,color:theme.text,fontSize:12},
      transitionDuration:motion?.12:0,axisPointer:{...input.tooltip?.axisPointer,triggerEmphasis:false,shadowStyle:{color:theme.dark?'rgba(255,255,255,.045)':'rgba(55,80,105,.045)'},lineStyle:{color:theme.muted,width:1,type:'dashed'}}},
    series};
}

// Paint one option for the actual canvas width. Applying desktop and media options
// in succession can interrupt an in-flight ECharts path morph at its first frame.
export function paintChart(chart, theme, reduce) {
  const source = chart.__materialOptions;
  const small = chart.getWidth() <= 480;
  const input = small && source.compact ? {...source.base,...source.compact} : source.base;
  chart.__smallChart = small;
  chart.__materialTheme = theme.dark + '/' + reduce;
  chart.setOption(chartMaterials(input, theme, reduce), {replaceMerge:['series']});
}
