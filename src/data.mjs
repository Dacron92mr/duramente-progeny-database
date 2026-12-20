import { withCareers } from './career-categories.mjs';
import { withChampions } from './sibling-champions.mjs';
import { staticHorseList } from "./filtering.mjs";

export function createDataClient() {
  const staticData = {
    summary: null,
    horses: null,
    analytics: new Map(),
    details: new Map(),
  };

  const pending = new Map();
  let historicalHorses;
  const isLiveDigest = path => ['updates_recent.json','sync_meta.json','news_sync_meta.json'].includes(path) || path.startsWith('horse_news/');
  function fetchStaticData(path, revision) {
    const key = revision ? path + "@" + revision : path;
    if (!pending.has(key)) {
      const request = fetchUncached(path, revision).then(data => {
        if (isLiveDigest(path)) pending.delete(key);
        return data;
      }, error => { pending.delete(key); throw error; });
      pending.set(key, request);
    }
    return pending.get(key);
  }
  function staticBase() {
    return String(window.STATIC_DATA_BASE || "").replace(/\/$/, "");
  }

  function isStaticMode() {
    return Boolean(staticBase());
  }

  async function fetchUncached(path, revision) {
    const version = String(revision || window.STATIC_DATA_VERSION || "");
    let lastError;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const query = version ? `?v=${encodeURIComponent(version)}${attempt ? `-${attempt}` : ""}` : "";
      try {
        const response = await fetch(`${staticBase()}/${path}${query}`, {
          cache: attempt ? "reload" : isLiveDigest(path) ? "no-cache" : "default",
        });
        if (!response.ok) throw new Error(`Request failed: ${response.status}`);
        return await response.json();
      } catch (error) {
        lastError = error;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
      }
    }

    throw lastError;
  }

  async function getStaticSummary() {
    if (!staticData.summary) staticData.summary = await fetchStaticData("summary.json");
    return staticData.summary;
  }

  async function getStaticHorses() {
    staticData.horses ||= await fetchStaticData('horses.json');
    return staticData.horses;
  }

  function getHorsesWithHistory() {
    historicalHorses ||= Promise.all([getStaticHorses(), fetchStaticData('career_history.json')])
      .then(([horses, history]) => horses.map(horse => ({
        ...horse, affiliation_history: history.horses?.[horse.id]?.affiliations || [],
      }))).catch(error => { historicalHorses = null; throw error; });
    return historicalHorses;
  }

  async function listPopulation(params, { includeChampions = false } = {}) {
    const needsHistory = ['trainer','owner','q'].some(key => params.get(key));
    let horses = await (needsHistory ? getHorsesWithHistory() : getStaticHorses());
    if (includeChampions || params.get('sibling')) {
      horses = withChampions(horses, await fetchStaticData('black_type_siblings.json'));
    }
    if (params.get('breeding')) {
      horses = withCareers(horses, await fetchStaticData('post_racing_careers.json'));
    }
    const course = params.get('course');
    if (!course) return horses;
    const index = await getAnalytics('racecourse_population');
    const ids = new Set(index.courses[course]?.horse_ids || []);
    return horses.filter(horse => ids.has(String(horse.id)));
  }

  async function getStaticJson(url) {
    const parsed = new URL(url, window.location.href);
    if (parsed.pathname === "/api/summary") return getStaticSummary();
    if (parsed.pathname === "/api/horses") return staticHorseList(await listPopulation(parsed.searchParams), parsed.searchParams);
    if (parsed.pathname === "/api/horse") {
      const id = parsed.searchParams.get("id");
      if (!staticData.details.has(id)) {
        staticData.details.set(id, await fetchStaticData(`horses/${encodeURIComponent(id)}.json`));
      }
      return staticData.details.get(id);
    }
    if (parsed.pathname.startsWith("/data/analytics/")) {
      return fetchStaticData(parsed.pathname.replace(/^\/data\//, ""));
    }
    throw new Error(`Static route not found: ${parsed.pathname}`);
  }

  async function getJson(url) {
    if (isStaticMode()) return getStaticJson(url);
    if (url.startsWith('/api/horses?')) {
      const params = new URL(url, location.href).searchParams;
      if (params.get('course') || params.get('sibling') || params.get('breeding')) return getStaticJson(url);
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Request failed: ${response.status}`);
    return response.json();
  }

  async function getAnalytics(name) {
    if (!staticData.analytics.has(name)) {
      staticData.analytics.set(name, await getJson(`/data/analytics/${encodeURIComponent(name)}.json`));
    }
    return staticData.analytics.get(name);
  }


  return { listPopulation, staticData, isStaticMode, fetchStaticData, getStaticHorses, getHorsesWithHistory, getJson, getAnalytics };
}
