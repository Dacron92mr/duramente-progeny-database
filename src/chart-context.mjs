import { researchTopics, references, evidenceTypes } from './research-references.mjs';
/** Reading guidance only: never changes the chart's source data or calculation. */
const groups = [
  [/sireInvestigation/, 'sire_profile.json', '同龄累计胜场除以该世代产驹数，再换算为每百匹胜场。', '只比较已完整经历所选年龄的世代。'],
  [/(pedigree|production)Investigation/, '../horses.json', '每组胜马与重赏马分别按匹计数，分母包括该组全部收录产驹。', '可按世代、性别与最少产驹数筛选。'],
  [/IndexChart$/, 'sire_indices.json', 'AEI 的基准 1.00 是同期全部出赛马的平均奖金。', '这里采用 JBIS 中央平地赛的年度与世代记录。'],
  [/Leading|firstSeason/, 'leading_sire_history.json、leading_sire_top10.json、sire_category_rankings.json', '名次与奖金取自 JBIS 当年公布的榜单。', '前十名按所选年份与榜单分类排列。'],
  [/MaresCovered|StudFee/, 'sire_market.json', '社台与全国的平均值按当季实际配种的种牡马计算。', '排除大鸣大放时，总数与扣除值取自同一年度名册。配种费采用当年公布金额。'],
  [/annualPerformance/, 'annual_progeny_performance.json', '每个赛季分别列出胜场、出赛次数、出赛马数与奖金。', '胜场可按赛事体系或重赏级别查看。'],
  [/gradedWins/, 'sire_profile.json', '时间轴的一个点是一场重赏胜利。', '日期、获胜马与级别均取自该场赛果。'],
  [/SameAge|Development/, 'crops.json、../horses.json、../horses/*.json', '按年龄逐年累积胜场，再按世代全部产驹折算每百匹胜场。', '尚在进行的年龄段用空心点标记。'],
  [/Awd|DistanceDistribution/, 'awd.json、distance_surface.json', '平均胜距取距离已知的平地胜场，每场计一次。', '草地、泥地分开统计，单位为米。'],
  [/Concentration|CropEarnings/, 'crops.json、../horses.json', '以世代总奖金计算各马所占份额。', '个体分布只收录奖金已知的马，包括奖金为零的记录。'],
  [/sireCrop|sireAchievement/, 'crops.json、../horses.json', '胜马率与重赏马率均以本世代收录产驹数为分母。', '各世代可观察的赛季数随出生年份而异。'],
  [/bms|nicking/, 'bms_lines.json、broodmare_sires.json、pedigree.json', '母父组的胜马率和重赏马率以该组产驹数计算。', '世代构成以同年出生的产驹为分母，奖金单位为万日元。'],
  [/femaleFamily/, 'pedigree.json、../horses.json', '每匹马按母系归入牝系。', '分性别比较时，分别以该牝系中各性别的收录产驹数计算。'],
  [/cross/, 'pedigree.json', '按五代血统表中的重复祖先归组，每一组单独计数。', '同一匹马可属于多个祖先组。'],
  [/dosage/, 'dosage.json', 'DI 和 CD 来自家谱中五类祖先的点数。', '平均 DP 取点数资料完整的产驹。'],
  [/dam|FoalOrder/, 'dam_age.json、parity.json、../horses.json', '按母龄、实际生产胎次或血统登记序次分别归组。', '各项比例取对应字段有记录的产驹。'],
  [/coverMonth|foalMonth/, 'covering_months.json、../horses.json', '按出生月、配种月分别汇总产驹。', '配种月份取自已配对的血统登记记录。'],
  [/breeder/, 'breeders.json、../horses.json', '牧场胜马率以该场收录产驹数为分母。', '重赏马按匹计数，世代构成按出生年份分组。'],
  [/club/, '../horses.json', '俱乐部归属取最后确认的马主。', '桑基图一条连线表示从同一牧场走向同一俱乐部的产驹数。'],
  [/racecourse/, 'racecourses.json', '胜率、连对率与前三率均按有正式名次的出赛计算。', '同一匹马在同一赛场出赛多次，每次分别计数。'],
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
