// A dam is a shared key, not proof that the horse has a winning sibling.
// Exclude the horse itself, placed runs and Listed wins before selecting the best win.
const grades = ['G1', 'JpnI', 'G2', 'JpnII', 'G3', 'JpnIII'];

export function siblingChampions(horse, catalogue) {
  const rows = catalogue?.dams?.[horse.dam_netkeiba_id] || [];
  return rows.flatMap(sibling => {
    if (!(sibling.netkeiba_id || sibling.catalogue_id) || (horse.netkeiba_id && sibling.netkeiba_id === horse.netkeiba_id) ||
        String(sibling.localId) === String(horse.id) || sibling.name === horse.name) return [];
    const win = (sibling.evidence || [])
      .filter(e => e.finish === 1 && grades.includes(e.grade) && /^https:\/\//.test(e.source_url))
      .sort((a,b) => grades.indexOf(a.grade) - grades.indexOf(b.grade))[0];
    return win ? [{ name: sibling.name, ...win }] : [];
  }).sort((a,b) => grades.indexOf(a.grade) - grades.indexOf(b.grade));
}

export function withChampions(horses, catalogue) {
  return horses.map(horse => {
    const champions = siblingChampions(horse, catalogue);
    return {
      ...horse, champions,
      sibling_g1: champions.filter(s => s.grade === 'G1').map(s => s.name).join('、'),
      sibling_graded: champions.map(s => s.name).join('、'),
    };
  });
}
