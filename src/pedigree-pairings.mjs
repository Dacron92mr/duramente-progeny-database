// Editorial order within the two exhibits. Eligibility and figures use current catalogue results.
const gradedOrder = ['オルフェーヴル','ディープインパクト','ハーツクライ',"Harlan's Holiday"];
const steadyOrder = ['Orpen','キングヘイロー','Frankel','Smart Strike','ハービンジャー'];
const classOrder = ['G1','G2','G3','Listed','Open','3勝クラス','2勝クラス','1勝クラス'];
const wins = horse => Number(horse.career_summary?.match(/(\d+)勝/)?.[1] || 0);
const priority = horse => {
  const index = classOrder.indexOf(horse.achievement_class);
  return index === -1 ? classOrder.length : index;
};

export function pairingGroups(horses, summaries) {
  const members = new Map();
  for (const horse of horses) {
    if (!members.has(horse.broodmare_sire)) members.set(horse.broodmare_sire, []);
    members.get(horse.broodmare_sire).push(horse);
  }
  const rows = summaries.map(summary => {
    const family = members.get(summary.label) || [];
    const representatives = family.filter(horse=>wins(horse)>0).sort((a,b)=>
      priority(a)-priority(b) || (b.earnings_netkeiba ?? b.earnings_jbis ?? 0)-(a.earnings_netkeiba ?? a.earnings_jbis ?? 0)
    ).slice(0,3);
    return {...summary, representatives,
      listed:family.filter(horse=>horse.achievement_class==='Listed').length,
      established:family.filter(horse=>priority(horse)<=classOrder.indexOf('2勝クラス')).length};
  });
  const inOrder = (order, eligible) => order.map(label=>rows.find(row=>row.label===label)).filter(row=>row && eligible(row));
  const multiple = rows.filter(row=>row.graded_winners>=2);
  const graded = [...inOrder(gradedOrder,row=>row.graded_winners>=2),...multiple.filter(row=>!gradedOrder.includes(row.label))];
  const steady = inOrder(steadyOrder,row=>row.foals>=4 && (row.winner_foal_rate>=.75 || row.established>=2));
  const core = [...new Map([...graded,...steady].map(row=>[row.label,row])).values()].slice(0,10);
  const largest = [...rows].sort((a,b)=>b.foals-a.foals || b.winners-a.winners || a.label.localeCompare(b.label,'ja')).slice(0,12);
  return {graded,steady,core,largest};
}

export function cohortShares(horses, primaryLines) {
  const years = new Map();
  const lines = new Set(primaryLines);
  for (const horse of horses) {
    const year = Number(horse.birth_year);
    if (!year) continue;
    const line = horse.bms_line || '未分类';
    lines.add(line);
    if (!years.has(year)) years.set(year,{year,total:0,counts:{}});
    const row = years.get(year);
    row.total++;
    row.counts[line] = (row.counts[line] || 0) + 1;
  }
  return {lines:[...lines],years:[...years.values()].sort((a,b)=>a.year-b.year)};
}

// Keep the catalogue intact. Small lines outside the five named families are
// included in Other here only, with their own counts available on hover.
export function matingShares(horses, lines) {
  const {years} = cohortShares(horses, lines);
  return years.map(({year,total,counts}) => {
    const extra = Object.entries(counts).filter(([line]) => !lines.includes(line));
    const grouped = lines.map(line => (counts[line] || 0) +
      (line === 'Other' ? extra.reduce((n,[,count]) => n+count,0) : 0));
    return {year,total,extra,grouped};
  });
}
