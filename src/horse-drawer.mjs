import { verifiedCareer } from './career-categories.mjs';
import { createProfileModel } from './profile-model.mjs';
import { renderProfile, bindProfile } from './horse-profile.mjs';
import {mountHorsePhoto} from './horse-photo.mjs';
import { setBackgroundInert } from './dialog.mjs';

// The dam key groups editorial cards. An aunt is a relative of the dam,
// not a sibling of the horse. Only verified local identities become buttons.
export function notableRelatives(horse, catalog, horses) {
  const entries = catalog?.dams?.[horse.dam_netkeiba_id] || [];
  return entries.flatMap(relative => {
    if (relative.netkeiba_id === horse.netkeiba_id || relative.localId === horse.id) return [];
    if (relative.localId != null) {
      const target = horses.find(h => h.id === relative.localId);
      if (!target || target.netkeiba_id !== relative.netkeiba_id || target.name !== relative.name ||
          (relative.relation === 'sibling' && target.dam_netkeiba_id !== horse.dam_netkeiba_id)) return [];
    }
    const offspring = (relative.offspring_ids || []).flatMap(id => {
      const foal = horses.find(h => h.id === id && h.dam_netkeiba_id === relative.netkeiba_id);
      return foal ? [{localId:foal.id, name:foal.name}] : [];
    });
    return [{...relative, offspring}];
  });
}

/** Owns drawer lifecycle, async identity checks and focus restoration. */
export function createHorseDrawer({ state, els, writeUrlState, getHorseIds, ensureHorseSequence,
  fetchStaticData, getStaticHorses, getJson, horseDamCell, raceRows, studSection,
  damAgeText, ownerCell, navigateToProgeny, mountMareProfile }) {
  let lastFocusedElement = null;
  let notableCatalog;
  function updateHorseNavigation() {
    const index = getHorseIds().indexOf(String(state.horse));
    els.previousHorse.disabled = index <= 0;
    els.nextHorse.disabled = index < 0 || index >= getHorseIds().length - 1;
    els.previousHorse.title = index > 0 ? `${index} / ${getHorseIds().length}` : "已经是第一匹产驹";
    els.nextHorse.title = index >= 0 && index < getHorseIds().length - 1 ? `${index + 2} / ${getHorseIds().length}` : "已经是最后一匹产驹";
  }

  async function openAdjacentHorse(direction) {
    const ids = await ensureHorseSequence();
    const index = ids.indexOf(String(state.horse));
    const nextId = ids[index + direction];
    if (nextId) openHorse(nextId, { preserveFocus: true });
  }

  let gradedSiblingCatalog;
  let careerCatalog,blackTypeCatalog,historyCatalog;

  async function openHorse(id, { trigger = null, updateHistory = true, preserveFocus = false } = {}) {
    if (!id) return;
    const requestedId = String(id);
    const wasOpen = els.drawer.classList.contains("open");
    if (!preserveFocus && !wasOpen) lastFocusedElement = trigger || document.activeElement;
    state.horse = String(id);
    if (updateHistory) writeUrlState("push");
    els.detail.innerHTML = `<h2 id="drawerTitle">马匹详情</h2><p class="muted" role="status">正在加载马匹详情…</p>`;
    els.drawer.classList.add("open");
    els.drawer.setAttribute("aria-hidden", "false");
    document.body.classList.add("drawer-open");
    setBackgroundInert(els.drawer, true);
    els.drawerPanel.scrollTop = 0;
    updateHorseNavigation();
    if (!preserveFocus && !wasOpen) els.drawerPanel.focus();
    gradedSiblingCatalog ||= fetchStaticData("graded_siblings.json").catch(() => { gradedSiblingCatalog = null; return { dams: {} }; });
    careerCatalog ||= fetchStaticData('post_racing_careers.json').catch(()=>{careerCatalog=null;return {horses:{}};});
    blackTypeCatalog ||= fetchStaticData('black_type_siblings.json').catch(()=>{blackTypeCatalog=null;return {dams:{}};});
    notableCatalog ||= fetchStaticData('notable_siblings.json').catch(()=>{notableCatalog=null;return {dams:{}};});
    historyCatalog ||= fetchStaticData('career_history.json').catch(()=>{historyCatalog=null;return {horses:{}};});
    const newsBucket = fetchStaticData(`horse_news/${Number(id) % 32}.json`).catch(() => ({}));
    let result;
    try { result = await Promise.all([
      getJson(`/api/horse?id=${encodeURIComponent(id)}`), gradedSiblingCatalog, getStaticHorses(), careerCatalog, blackTypeCatalog, notableCatalog, historyCatalog, newsBucket,
    ]); } catch (error) {
      if (state.horse !== requestedId) return;
      els.detail.innerHTML = '<h2 id="drawerTitle">马匹详情</h2><div class="load-error" role="alert">详情暂时无法载入。<button type="button" id="retryDetail">重试</button></div>';
      els.detail.querySelector('#retryDetail').addEventListener('click', () => openHorse(requestedId, { updateHistory: false }));
      return;
    }
    if (state.horse !== requestedId) return;
    const [data, relatives, allHorses, careers, blackTypes, notables, histories, news] = result;
    const horse = data.horse;
    const siblings = window.DuramenteRelatives.gradedSiblings(horse, allHorses, relatives);
    const vm = createProfileModel(data, siblings, allHorses);
    const career = verifiedCareer(horse, careers);
    const history=histories.horses[String(id)];
    vm.affiliations=horse.netkeiba_id && history?.netkeiba_id===horse.netkeiba_id?history.affiliations:[];
    vm.raceAttributions=horse.netkeiba_id && history?.netkeiba_id===horse.netkeiba_id?history.race_attributions:[];
    vm.registration=horse.netkeiba_id && history?.netkeiba_id===horse.netkeiba_id?history.registration:[];
    vm.news = (news[requestedId] || []).filter(event => {
      if (horse.netkeiba_id) return String(event.netkeiba_id) === String(horse.netkeiba_id);
      return !event.netkeiba_id && ['name', 'dam', 'foal_birth_date'].every(key =>
        horse[key] && event.catalog_identity?.[key] === horse[key]);
    });
    vm.postRacing = career?.events || [];
    vm.blackType=(blackTypes.dams[horse.dam_netkeiba_id]||[]).filter(s=>s.netkeiba_id!==horse.netkeiba_id);
    vm.notableSiblings = notableRelatives(horse, notables, allHorses);
    const helpers = { horseDamCell, raceRows, studSection, damAgeText, ownerCell };
    const profile = renderProfile(vm, helpers);
    els.detail.innerHTML = profile.html;
    mountMareProfile?.(els.detail.querySelector('[data-mare-profile]'), horse);
    const header=els.drawerPanel.querySelector('#drawerHeader');
    header.querySelector('.profile-controls')?.remove();
    header.append(els.detail.querySelector('.profile-controls'));
    header.querySelector('#drawerCompactName').textContent=horse.name;
    els.drawerPanel.onscroll=()=>header.classList.toggle('is-scrolled',els.drawerPanel.scrollTop>120);
    header.classList.remove('is-scrolled');
    if(!header._resize){header._resize=new ResizeObserver(()=>els.drawerPanel.style.setProperty('--profile-header-height',`${header.offsetHeight+24}px`));header._resize.observe(header);}
    els.drawerPanel.classList.toggle('has-breeding', profile.hasBreeding);
    bindProfile(els.detail, els.drawerPanel, vm, helpers, {
      openHorse,
      explore: navigateToProgeny,
    });
    updateHorseNavigation();
    await mountHorsePhoto(horse, els.detail.querySelector("#horsePhoto"), fetchStaticData);
  }

  function closeDrawer({ updateHistory = true, restoreFocus = true } = {}) {
    if (!els.drawer.classList.contains("open") && !state.horse) return;
    els.drawer.classList.remove("open");
    els.drawer.setAttribute("aria-hidden", "true");
    document.body.classList.remove("drawer-open");
    setBackgroundInert(els.drawer, false);
    state.horse = "";
    if (updateHistory) writeUrlState("push");
    if (restoreFocus && lastFocusedElement?.isConnected) lastFocusedElement.focus();
  }

  return { openHorse, closeDrawer, openAdjacentHorse, updateHorseNavigation };
}
