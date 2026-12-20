import { careerFilter, careerOf } from './career-categories.mjs';
import {historyNames} from './life-records.mjs';
import { horseDamAgeBucket } from "./format.mjs";

export const normalizeSearch = value => String(value ?? '').normalize('NFKC').toLowerCase().trim();

// Rank matches on the horse itself before hits in a dam, trainer or other metadata.
export function horseSearchRank(horse, query) {
  const names = [horse.name, horse.name_en, horse.hkjc_name_zh].filter(Boolean).map(normalizeSearch);
  const aliases = normalizeSearch(horse.search_aliases).split(/\s+/).filter(Boolean);
  if (names.includes(query) || aliases.includes(query)) return 0;
  if ([...names, ...aliases].some(value => value.startsWith(query))) return 1;
  return [...names, ...aliases].some(value => value.includes(query)) ? 2 : 3;
}

export function searchText(horse) {
  return normalizeSearch([
    horse.name,
    horse.name_en,
    horse.hkjc_name_zh,
    horse.search_aliases,
    horse.dam,
    horse.pedigree_crosses,
    horse.broodmare_sire,
    ...historyNames(horse,"owner"),
    ...historyNames(horse,"trainer"),
    horse.breeder,
  ].filter(Boolean).join(" "));
}

// The pedigree index sorts sire positions first, then dam positions by generation.
// An exact form must not also match longer crosses starting with the same pair.
function canonicalForm(form) {
  return form.toUpperCase().split(/[X×]/).sort((a, b) =>
    a[0] === b[0] ? Number(a.slice(1)) - Number(b.slice(1)) : a[0] === 'S' ? -1 : 1
  ).join('×');
}

export function pedigreeCrosses(text) {
  const entries = [];
  const pattern = /([^:：]+?)\s*[:：]\s*([SM]\d+(?:[×x][SM]\d+)+(?:\s*[,，;；、]\s*[SM]\d+(?:[×x][SM]\d+)+)*)/gi;
  for (const [, ancestor, forms] of String(text || '').matchAll(pattern)) {
    const name = ancestor.trim().replace(/^[,，;；、]\s*/, '').replace(/\s+/g, ' ');
    for (const form of forms.split(/\s*[,，;；、]\s*/)) {
      entries.push({ name, form });
    }
  }
  return entries;
}

function matchQuery(query) {
  const match = query.match(/^(.+?)\s*[:：\s]\s*([sm]\d+(?:[×x][sm]\d+)+)$/i);
  if (!match) return horse => searchText(horse).includes(query);
  const ancestor = match[1].trim();
  const pattern = canonicalForm(match[2]);
  return horse => pedigreeCrosses(horse.pedigree_crosses).some(
    ({ name, form }) => name.toLowerCase() === ancestor && canonicalForm(form) === pattern
  );
}

export function staticSortValue(horse, sort) {
  if (sort === "birth_year") return Number(horse.birth_year || -1);
  if (sort === "sex") return horse.sex || "";
  if (sort === "earnings_jbis") return Number(horse.earnings_jbis ?? -1);
  if (sort === "earnings_netkeiba") return Number(horse.earnings_netkeiba ?? -1);
  return horse.name || "";
}

export const QUICK_FILTER_LABELS = {
  active: '现役', g1: 'G1 冠军', graded: '重赏冠军（含 G1）', hkjc: '有香港官方译名', breeding: '有繁殖记录',
};
export function matchesQuickFilter(horse, quick) {
  if (quick === 'active') return horse.status === '現役';
  if (quick === 'g1') return horse.achievement_class === 'G1';
  if (quick === 'graded') return ['G1', 'G2', 'G3'].includes(horse.achievement_class);
  if (quick === 'hkjc') return Boolean(horse.hkjc_name_zh?.trim());
  if (quick === 'breeding') return ['Stud Record', 'Progeny Record'].includes(horse.breeding_role);
  return true;
}
export function filterAndSortHorses(horses, params) {
  const search = normalizeSearch(params.get("q"));
  const matchesSearch = search && matchQuery(search);
  const sort = params.get("sort") || "earnings_netkeiba";
  const direction = params.get("dir") === "asc" ? "asc" : "desc";

  const checks = [
    ["sex", "sex"],
    ["year", "birth_year"],
    ["color", "color"],
    ["region", "trainer_region"],
    ["trainer", "trainer"],
    ["owner", "owner"],
    ["breeder", "breeder"],
    ["broodmare_sire", "broodmare_sire"],
    ["female_family", "female_family"],
    ["bms_line", "bms_line"],
    ["achievement", "achievement_class"],
  ];

  const career = careerFilter(params.get('breeding'));
  const filtered = horses.filter((horse) => {
    if (career === 'なし' ? horse.breeding_role !== career : career && careerOf(horse) !== career) return false;
    if (params.get('sibling') === 'g1' && !horse.sibling_g1) return false;
    if (params.get('sibling') === 'graded' && !horse.sibling_graded) return false;
    if (!matchesQuickFilter(horse, params.get("quick"))) return false;
    if (matchesSearch && !matchesSearch(horse)) return false;
    const damAgeBucket = params.get("dam_age_bucket");
    if (damAgeBucket && horseDamAgeBucket(horse) !== damAgeBucket) return false;
    return checks.every(([param, field]) => {
      const value = params.get(param);
      return !value || (["trainer","owner"].includes(field) ? historyNames(horse,field).includes(value) : String(horse[field] ?? "") === value);
    });
  });

  const ranks = search && new Map(filtered.map(horse => [horse, horseSearchRank(horse, search)]));
  filtered.sort((left, right) => {
    if (ranks && ranks.get(left) !== ranks.get(right)) return ranks.get(left) - ranks.get(right);
    const a = staticSortValue(left, sort);
    const b = staticSortValue(right, sort);
    let result = 0;
    if (typeof a === "number" && typeof b === "number") {
      result = a - b;
    } else {
      result = String(a).localeCompare(String(b), "ja");
    }
    if (result !== 0) return direction === "asc" ? result : -result;
    return String(left.name || "").localeCompare(String(right.name || ""), "ja");
  });

  return filtered;
}

export function staticHorseList(horses, params) {
  const filtered = filterAndSortHorses(horses, params);
  const rawLimit = Number(params.get('limit') || 50);
  const rawOffset = Number(params.get('offset') || 0);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 50;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
  return { total: filtered.length, items: filtered.slice(offset, offset + limit) };
}
