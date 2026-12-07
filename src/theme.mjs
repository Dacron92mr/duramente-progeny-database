import { applyShellTheme } from './library-shell.mjs';
import { paintChart } from './chart-materials.mjs';

export function createThemeController({ chartRegistry, chartThemeColors, getDialogChart }) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  function applyChartTheme(chart) {
    if (!chart || chart.isDisposed()) return;
    const theme = chartThemeColors();
    const key = theme.dark + '/' + motion.matches;
    if (key === chart.__materialTheme) return;
    if (chart.__materialOptions && !chart.__materialOptions.base.geo) {
      paintChart(chart, theme, motion.matches);
      return;
    }
    chart.__materialTheme = key;
    // Preserve map zoom, markers and the series selected in an enlarged figure.
    const current = chart.getOption();
    const axis = axes => (axes || []).map(() => ({axisLabel:{color:theme.muted},nameTextStyle:{color:theme.muted},splitLine:{lineStyle:{color:theme.line}}}));
    chart.setOption({
      animation:!motion.matches && current.animation !== false,
      geo:(current.geo || []).map(() => ({itemStyle:{areaColor:theme.dark?'#30323A':'#E8EDF2',borderColor:theme.line}})),
      xAxis:axis(current.xAxis), yAxis:axis(current.yAxis),
      textStyle:{color:theme.text},legend:(current.legend || []).map(()=>({textStyle:{color:theme.text}})),
      tooltip:(current.tooltip || []).map(()=>({backgroundColor:theme.surface,borderColor:theme.line,textStyle:{color:theme.text}})),
    });
  }

  function refreshChartTheme() {
    for (const chart of [...chartRegistry.values(),getDialogChart()].filter(Boolean)) {
      if (!chart.isDisposed()) applyChartTheme(chart);
    }
  }
  motion.addEventListener('change',refreshChartTheme);
  function applyTheme(preference,{persist=true}={}) {
    applyShellTheme(preference,persist);
    requestAnimationFrame(refreshChartTheme);
  }
  return {applyChartTheme,refreshChartTheme,applyTheme};
}
