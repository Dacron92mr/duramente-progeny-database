import {classifiedRace} from './race-surfaces.mjs';
// Derived views never mutate source records or replace the database career summary.
export function racingBreakdown(races) {
  const valid = race => Number.isInteger(race.finish) && race.finish > 0;
  const group = key => {
    const buckets = new Map();
    for (const race of races) {
      const label = key(race); const row = buckets.get(label) || { key: label, records: [], n: 0, wins: 0, top3: 0 };
      row.records.push(race);
      if (valid(race)) { row.n++; row.wins += race.finish === 1 ? 1 : 0; row.top3 += race.finish <= 3 ? 1 : 0; }
      buckets.set(label, row);
    }
    return [...buckets.values()].map(row => ({ ...row, excluded: row.records.length-row.n, winRate: row.n ? row.wins/row.n : null, top3Rate: row.n ? row.top3/row.n : null }));
  };
  return {
    total: races.length, valid: races.filter(valid).length,
    year: group(r => /^\d{4}[/-]/.test(r.race_date || '') ? r.race_date.slice(0,4) : '未知年份').sort((a,b)=>a.key.localeCompare(b.key)),
    surface: group(r => ({芝:'草地',ダ:'泥地',障:'障碍',合成:'合成跑道'})[r.surface] || '未确认场地'),
    distance: group(r => Number.isFinite(r.distance_m) && r.distance_m > 0 ? r.distance_m <= 1200 ? '≤1200m' : r.distance_m <= 1600 ? '1201–1600m' : r.distance_m <= 2000 ? '1601–2000m' : r.distance_m <= 2400 ? '2001–2400m' : '>2400m' : '未知距离'),
    victories: races.filter(r => r.finish === 1),
  };
}
// A transfer to regional racing can leave the previous owner's silk on the horse.
// Use an independently matching owner in the JRA catalogue in that case.
function ownerSilk(horse, catalogue, horses) {
  const sameOwner = row => row.owner_id === horse.owner_id && row.owner === horse.owner;
  const local = horse.trainer_region === '地方' || horse.affiliation?.includes('地方');
  const direct = horse.owner_color_url || (catalogue && sameOwner(catalogue) && catalogue.owner_color_url);
  if (!local && direct) return direct;
  if (!horse.owner_id || !horse.owner) return '';
  const matches = new Set(horses.filter(row => sameOwner(row) && row.owner_color_url &&
    ['美浦', '栗東'].includes(row.trainer_region) && !row.affiliation?.includes('地方'))
    .map(row => row.owner_color_url));
  return matches.size === 1 ? [...matches][0] : '';
}

export function createProfileModel(data, siblings = [], horses = []) {
  const h = data.horse;
  const sourceRaces=data.races||[]; const normalizedRaces=sourceRaces.map(classifiedRace); const races=normalizedRaces.every((r,i)=>r===sourceRaces[i])?sourceRaces:normalizedRaces;
  const catalogue = horses.find(row => row.id === h.id && row.netkeiba_id === h.netkeiba_id);
  const summary = catalogue?.major_win === h.major_win ? catalogue : null;
  const local = new Map(horses.filter(h=>h.netkeiba_id).map(h=>[String(h.netkeiba_id),h.id]));
  return {
    id: String(h.id),
    identity: { name:h.name, english:h.name_en, chinese:h.hkjc_name_zh, sex:h.sex, color:h.color, born:h.birth_date || h.birth_year, region:h.trainer_region, affiliation:h.affiliation, trainer:h.trainer, breeder:h.breeder, owner:h.owner, birthplace:h.birthplace, netkeibaId:h.netkeiba_id, jbisId:h.jbis_id,
      ownerSilk: ownerSilk(h, catalogue, horses),
      nameOriginJa: h.name_origin_ja || catalogue?.name_origin_ja,
      nameOriginZh: h.name_origin_zh || catalogue?.name_origin_zh,
    },
    pedigree: { sire:h.sire || 'ドゥラメンテ', dam:{name:h.dam, birthYear:h.dam_birth_year, age:h.dam_age_at_foaling, parity:h.dam_biological_parity, registeredOrder:h.dam_registered_foal_order, netkeibaId:h.dam_netkeiba_id, jbisId:h.dam_jbis_id}, broodmareSire:{name:h.broodmare_sire,line:h.bms_line}, family:h.female_family, crosses:h.pedigree_crosses, dp:h.dosage_profile, points:h.dosage_points, di:h.dosage_index, cd:h.center_of_distribution,
      siblings:siblings.map(s=>({...s,localId:local.get(String(s.netkeiba_id)) ?? null})) },
    racing: { summary:h.career_summary, achievement:h.achievement_class, majorWin:h.major_win, majorWinGrade:summary?.major_win_grade ?? summary?.major_win_evidence?.grade, records:races, breakdown:racingBreakdown(races) },
    breeding: { records:data.stud || [], role:h.breeding_role },
    sources:data.sources || [], sourceHorse:h,
  };
}
