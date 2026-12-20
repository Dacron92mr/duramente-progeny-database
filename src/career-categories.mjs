// A horse has one primary destination. A lead horse may still compete at RRC.
export const careerLabels = Object.freeze({
  stallion: '种牡马', broodmare: '繁殖牝马', leading: '赛马场诱导马', teaser: '牧场试情马',
  university_equestrian: '大学马术部', equestrian: '乘马与马术', aftercare: '退役安养', ceremonial: '祭典御神马',
});

export function careerFilter(value) {
  if (value === 'Stud Record') return 'stallion';
  if (value === 'Progeny Record') return 'broodmare';
  return Object.hasOwn(careerLabels, value) || value === 'なし' ? value : '';
}

export function verifiedCareer(horse, catalog) {
  const row = catalog?.horses?.[horse.id];
  if (!horse.netkeiba_id || row?.netkeiba_id !== horse.netkeiba_id || horse.name !== row.name ||
      horse.dam !== row.dam || row.sire !== 'ドゥラメンテ' || !Object.hasOwn(careerLabels, row.category)) return null;
  if (!row.events?.length || !row.events.every(e => ['confirmed','announced'].includes(e.status) &&
      e.verified_at && e.source_name && /^https:\/\/[^/]+\//.test(e.source_url))) return null;
  return row;
}

export function careerOf(horse, entry) {
  return entry?.category || horse.second_career || (horse.breeding_role === 'なし' ? '' : careerFilter(horse.breeding_role));
}

export function withCareers(horses, catalog) {
  return horses.map(horse => ({...horse, second_career: careerOf(horse, verifiedCareer(horse, catalog))}));
}

// A social update can corroborate a placement without being a career change.
const dailyKinds = new Set(['reported_update', 'riding_club_update', 'broodmare_update']);
export function careerTimeline(events = []) {
  const sorted = [...events].sort((a,b) => b.date.localeCompare(a.date) ||
    Number(b.status === 'confirmed') - Number(a.status === 'confirmed'));
  const milestones = sorted.filter(e => !dailyKinds.has(e.event_kind));
  return milestones.length ? milestones : sorted.slice(0, 1);
}
