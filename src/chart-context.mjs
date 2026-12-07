import { researchTopics, references, evidenceTypes } from './research-references.mjs';
/** Reading guidance only: never changes the chart's source data or calculation. */
const groups = [
  [/sireInvestigation/, 'sire_profile.json', '原有同龄累计胜场 / 该世代全部产驹 × 100；不是独立胜马率。', '仅纳入完整经历所选年龄年度的世代；点击图形或选择 A/B，再打开对应产驹。'],
  [/(pedigree|production)Investigation/, '../horses.json', '已确认胜马或重赏马 / 当前分组全部收录产驹；尚未收录的战绩不推断为未胜。', '按所选世代、性别与最低样本量分组；点击选择 A，再与 B 对照，差异不是因果效应。'],
  [/IndexChart$/, 'sire_indices.json', 'AEI 以同期全部出赛马平均收得奖金为基准（1.00）；JBIS 中央平地赛口径。', '年度或出生世代；不与地方、海外口径直接合并。'],
  [/Leading|firstSeason/, 'leading_sire_history.json、leading_sire_top10.json、sire_category_rankings.json', '排名、奖金为原榜单值，不是比率；Top 10 只显示头部种牡马。', '所选年份与榜单分类；缺失榜单不代表零。'],
  [/MaresCovered|StudFee/, 'sire_market.json', '配种规模按各年实际配种的种牡马计算。剔除大鸣大放时，总数与扣除值均取自同一份年表。', '年度；公布费用不等于实际成交价格。'],
  [/annualPerformance/, 'annual_progeny_performance.json', '胜场、出赛次数、独立出赛马或年度奖金，依当前图例区分；计数无比例分母。', '年度及 JRA／NAR／海外，或 G1／G2／G3；不同统计单位不可相加。'],
  [/gradedWins/, 'sire_profile.json', '每点一场已登记重赏胜利；无比例分母。', '日期、马匹及原赛事级别；不表示所有参赛记录。'],
  [/SameAge|Development/, 'crops.json、../horses.json、../horses/*.json', '胜场按年龄累积；每100匹指标以对应世代全部产驹为分母。', '出生世代及所选年龄；未完成年龄阶段与完整阶段不可等同。'],
  [/Awd|DistanceDistribution/, 'awd.json、distance_surface.json', '只纳入距离已知的胜场；平均胜距按有效胜场加权。', '世代、草地／泥地；不含障碍及距离缺失胜场。'],
  [/Concentration|CropEarnings/, 'crops.json、../horses.json', '集中度以该世代总奖金为分母；分布图每点为奖金已知产驹，包含真实零值。', '出生世代；观察年限不同，极端奖金可影响均值。'],
  [/sireCrop|sireAchievement/, 'crops.json、../horses.json', '胜马率／重赏马率以各世代全部产驹为分母；AEI 另用同期平均。', '出生世代与全库；成就层级非互斥，各世代观察年限不同。'],
  [/bms|nicking/, 'bms_lines.json、broodmare_sires.json、pedigree.json', '胜马率／重赏马率以各组产驹数为分母；世代构成以该世代产驹为分母；奖金为万日元。', '六大母父系、具体母父及所选性别／世代；小样本区间较宽，不能推断因果。'],
  [/femaleFamily/, 'pedigree.json、../horses.json', '比例以对应牝系（及所选性别）产驹为分母；数量与总奖金无比例分母。', '牝系；未分类资料及展示数量限制见当前筛选。'],
  [/cross/, 'pedigree.json', '比例以各 Cross 祖先组合的产驹为分母；同一马可计入多个组合。', '主要祖先／组合；各组重叠，不能相加或解释为独立效应。'],
  [/dosage/, 'dosage.json', 'DI、CD 为血统点数公式指标；平均 DP 以有有效资料的产驹为分母。', '有效 DP／DI／CD 记录；血统结构指标不等于实测竞技能力。'],
  [/dam|FoalOrder/, 'dam_age.json、parity.json、../horses.json', '比例以对应母龄或胎次组的有效产驹为分母；未知母龄／胎次不补零。', '母龄、真实胎次或登记序次；三者不可混用，组间非随机分配。'],
  [/coverMonth|foalMonth/, 'covering_months.json、../horses.json', '以月份已知的组内产驹计算数量或比例；配种月采用已匹配 Stud Book 资料。', '月份及当前指标；缺失月份不补零，匹配覆盖可能不均。'],
  [/breeder/, 'breeders.json、../horses.json', '胜马率以各牧场产驹数为分母；重赏图统计独立重赏马；世代构成以各牧场产驹为分母。', '主要牧场与世代；展示规模限制及登记名称合并影响分组。'],
  [/club/, '../horses.json', '比例以所选俱乐部／性别／世代的收录产驹为分母；桑基连线为产驹数。', '当前马主归属的俱乐部、全库或牧场；非历史持有份额，不代表投资回报。'],
  [/racecourse/, 'racecourses.json', '胜率、连对率、前三率以有正式名次的出赛为分母；胜场平均距离仅用有效胜场。', '赛马场、场地与距离；重复出赛不是独立马匹样本。'],
];
export function chartContext(id) { return groups.find(([pattern]) => pattern.test(id))?.slice(1); }

const topics = ['同龄世代', '分组比较', 'AEI 与 CPI', '种牡马排名', '供用与配种费', '年度表现', '重赏胜利', '世代成长', '平均胜距', '世代奖金', '世代成就', '母父系', '牝系', '近交祖先', 'Dosage', '母龄与胎次', '出生与配种月份', '生产牧场', '俱乐部', '赛马场'];
const fileLabels = {
  'sire_profile':'种牡马生涯', 'horses':'产驹名录', 'sire_indices':'JBIS 指数',
  'leading_sire_history':'历年排名', 'leading_sire_top10':'历年十强', 'sire_category_rankings':'分类排名',
  'sire_market':'供用记录', 'annual_progeny_performance':'年度实绩', 'crops':'世代汇总',
  'awd':'平均胜距', 'distance_surface':'场地与距离', 'bms_lines':'母父系', 'broodmare_sires':'母父',
  'pedigree':'血统', 'dosage':'血统剂量', 'dam_age':'母龄', 'parity':'胎次',
  'covering_months':'配种月份', 'breeders':'生产牧场', 'racecourses':'赛马场实绩',
};

export function mountChartSources(root, chartIds) {
  const details = document.createElement('details');
  details.className = 'chart-sources';
  const summary = document.createElement('summary');
  summary.textContent = '数据口径与来源';
  details.append(summary);
  const fields = document.createElement('dl');
  fields.className = 'chart-methods';
  const files = new Set();
  for (const [index, [pattern, paths, definition, scope]] of groups.entries()) {
    if (!chartIds.some(id => pattern.test(id))) continue;
    const title = document.createElement('dt');
    title.textContent = topics[index];
    const note = document.createElement('dd');
    note.textContent = definition + scope;
    fields.append(title, note);
    for (const path of paths.split('、')) if (!path.includes('*')) files.add(path);
  }
  details.append(fields);
  const sources = document.createElement('nav');
  sources.className = 'chart-source-links';
  sources.setAttribute('aria-label','图表原始数据');
  for (const path of files) {
    const link = document.createElement('a');
    const name = path.split('/').at(-1).replace('.json','');
    link.href = './data/analytics/' + path;
    link.textContent = fileLabels[name] || name;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    sources.append(link);
  }
  if (files.size) {
    const raw = document.createElement('details');
    raw.className = 'chart-raw-data';
    const toggle = document.createElement('summary');
    toggle.textContent = '原始 JSON 数据 · 下载核对或再分析';
    raw.append(toggle, sources);
    details.append(raw);
  }
  const topicsOnPage = new Set([...root.querySelectorAll('[data-research-topic]')].map(el => el.dataset.researchTopic));
  for (const id of topicsOnPage) {
    const topic = researchTopics[id];
    const entry = document.createElement('p');
    entry.textContent = topic.method;
    details.append(entry);
    // Supplemental guides retain their original provenance even when the two inline links are full.
    for (const key of topic.refs) {
      const ref = references[key];
      if (ref.type === evidenceTypes.peerReviewed || topic.sources.some(([,url]) => url === ref.url)) continue;
      const link = document.createElement('a');
      link.href = ref.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.dataset.linkPurpose = 'source';
      link.textContent = ref.mobile.authors + ' · ' + ref.mobile.title;
      entry.append(' ',link);
    }
  }
  const seen = new Set();
  for (const node of root.querySelectorAll('.source-note:not([id]), .study-method')) {
    const key = node.dataset.researchTopic || node.textContent.trim();
    if (seen.has(key)) node.remove();
    else {
      seen.add(key);
      if (node.matches('.study-method')) {
        const header = document.createElement('h3');
        header.textContent = node.querySelector('summary').textContent;
        if (header.textContent === '统计说明') header.textContent = '分组比较';
        details.append(header, ...[...node.children].filter(el => el.tagName !== 'SUMMARY'));
        node.remove();
      } else details.append(node);
    }
  }
  root.append(details);
}
