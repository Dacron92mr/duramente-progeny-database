import { escapeHtml } from './format.mjs';
import { renderResearchSection } from './research-rendering.mjs';

export const labels = Object.freeze({
  career: '生涯战绩',
  history: '出赛记录',
  performance: '竞技表现',
  year: '年度表现',
  methodology: '统计说明',
  sources: '资料说明',
});

const conceptTitles = {
  dosage: '剂量理论｜DP · DI · CD',
  indices: '奖金指数｜AEI · CPI',
  awd: '平均胜距｜AWD',
  bms: '母父｜Broodmare Sire',
  family: '牝系｜Female Family',
  cross: '近交｜Cross',
  nicking: '配合相性｜Nicking',
};

export const concepts = Object.freeze(
  Object.fromEntries(
    Object.entries(conceptTitles).map(([id, title]) => [
      id,
      Object.freeze({ title }),
    ]),
  ),
);

export function conceptIntro(topicId, { heading = true } = {}) {
  const concept = concepts[topicId];
  if (!concept) {
    throw new Error(`Unknown research concept: ${topicId}`);
  }

  const title = heading
    ? `<h3>${escapeHtml(concept.title)}</h3>`
    : '';

  return `
    <div class="concept-intro">
      ${title}
      ${renderResearchSection(topicId)}
    </div>
  `;
}

export const dosageCategories =
  '<p class="dosage-categories">从速度到耐力：B · Brilliant（速度型） → I · Intermediate（中间型） → C · Classic（经典型） → S · Solid（耐力型） → P · Professional（长途型）。</p>';
