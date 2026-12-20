import {icon} from './icons.mjs';
import { renderBreedingYears } from './life-records.mjs';
import { renderRaceHistory } from './race-history.mjs';
import {effectiveSurface} from './race-surfaces.mjs';
import { escapeHtml, formatNumber, money } from "./format.mjs";

export function createDetailContent() {
  function horseDamCell(horse, linkClass = 'horse-link') {
    const dam = escapeHtml(horse.dam);
    if (horse.dam_jbis_id) {
      return `<a class="${linkClass}" data-link-purpose="source" href="https://www.jbis.jp/horse/${escapeHtml(horse.dam_jbis_id)}/" target="_blank" rel="noreferrer">${dam} ${icon('external')}</a>`;
    }
    if (horse.dam_netkeiba_id) {
      return `<a class="${linkClass}" data-link-purpose="source" href="https://db.netkeiba.com/horse/${escapeHtml(horse.dam_netkeiba_id)}/" target="_blank" rel="noreferrer">${dam} ${icon('external')}</a>`;
    }
    return dam;
  }

  function overseasPrize(race) {
    if (race.data?.earned_aud != null && race.data.earned_aud !== "") return `A$${formatNumber(race.data.earned_aud)}`;
    return money(race.prize);
  }

  function raceDistanceText(value, race) {
    if (effectiveSurface(race) === "合成") return `合成跑道 ${race.distance_m ? race.distance_m+"m" : ""}`;
    const text = String(value || "");
    const match = text.match(/^(芝|ダ|障)(\d+)$/);
    if (!match) return text;
    const surface = { 芝: "芝地", ダ: "泥地", 障: "障碍" }[match[1]];
    return `${surface} ${match[2]}m`;
  }

  function raceRows(races, horse, options) {
    return renderRaceHistory(races, {raceDistanceText, overseasPrize}, options);
  }

  function studTitle(studProfiles) {
    if (studProfiles.some((profile) => profile.role === "stallion")) return "种牡马记录";
    return "繁殖记录";
  }

  function localizedRecordText(value) {
    return String(value ?? "")
      .replaceAll("2027年からアロースタッドに供用予定。", "计划从 2027 年起在 Arrow Stud 配种。")
      .replaceAll("供用種雄馬。", "现役供用种牡马。")
      .replaceAll("父ドゥラメンテの繁殖登録馬。", "已登记为繁殖马，父系为ドゥラメンテ。")
      .replaceAll("繁殖牝馬。2025年にエピファネイアを種付、2026年に牡馬を出産。", "繁殖母马。2025年与エピファネイア配种，2026年产下牡驹。")
      .replaceAll("産駒は血統登録申込をされていません", "该产驹尚未申请血统登记")
      .replaceAll("ASB mare produce: foal deceased after birth.", "ASB 繁殖记录：产驹出生后死亡。")
      .replaceAll("ASB mare produce: missed.", "ASB 繁殖记录：未受孕。")
      .replaceAll("ASB mare produce: parentage verified.", "ASB 繁殖记录：血统关系已核验。")
      .replaceAll("Breednet public proof; ASB mare page is the profile link.", "Breednet 公开资料；详情链接指向 ASB 繁殖母马页面。")
      .replaceAll("Breednet/Racing NSW public proof; ASB mare page is the profile link.", "Breednet／Racing NSW 公开资料；详情链接指向 ASB 繁殖母马页面。")
      .replaceAll("報告なし", "暂无报告")
      .replaceAll("生産予定", "预计生产")
      .replaceAll("種付せず", "未配种")
      .replaceAll("双子流産", "双胎流产")
      .replaceAll("流産", "流产")
      .replaceAll("死産", "死产")
      .replaceAll("生後直死", "出生后死亡")
      .replaceAll("不受胎", "未受孕")
      .replaceAll("不明", "不明")
      .replaceAll("万円", "万日元")
      .replace(/^(\d+)年目$/, "第$1年");
  }

  function studSource(profile) {
    const note = profile.news?.find(n => n.article === profile.note && n.placement_source);
    const url = note?.url || profile.studbook_url;
    if (!/^https:\/\//.test(url || '') || !profile.source_name) return '';
    return `<a class="season-source" data-link-purpose="source" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(profile.source_name)} ${icon('external')}</a>`;
  }

  function studSection(studProfiles) {
    if (!studProfiles || !studProfiles.length) return "";
    return `
      <section class="stud-section">
        <h2>${escapeHtml(studTitle(studProfiles))}</h2>
        ${studProfiles.map((profile) => `
          <div class="stud-profile">
            ${renderBreedingYears(profile)}
            ${studSource(profile)}
            ${profile.note && (!['供用種雄馬。','父ドゥラメンテの繁殖登録馬。','繁殖牝馬。2025年にエピファネイアを種付、2026年に牡馬を出産。'].includes(profile.note) || !(profile.coverings?.length || profile.fees?.length || profile.foals?.length || profile.stallion_stats?.length)) ? `<p class="muted stud-note">${escapeHtml(localizedRecordText(profile.note))}</p>` : ""}
          </div>
        `).join("")}
      </section>
    `;
  }

  return { horseDamCell, raceRows, studSection };
}
