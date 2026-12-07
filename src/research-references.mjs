/**
 * Editorial research metadata only.
 *
 * Keep this module independent from HTML rendering, link behavior, and
 * statistical calculations. New sources should be added here with both full
 * publication metadata and compact mobile citation text.
 */

export const evidenceTypes = Object.freeze({
  peerReviewed: '同行评审研究',
  official: '官方说明',
  industryMethod: '行业方法',
  industryReport: '行业研究报道',
});

function createReference({
  id,
  authors,
  year,
  title,
  publisher,
  url,
  doi = null,
  type,
  summary,
  limitations,
  mobile,
}) {
  if (!mobile?.authors || !mobile?.title || !mobile?.publisher) {
    throw new Error(`Reference ${id} is missing compact mobile metadata`);
  }

  return Object.freeze({
    id,
    authors,
    year,
    title,
    publisher,
    url,
    doi,
    type,
    summary,
    limitations,
    mobile: Object.freeze({ ...mobile }),
    verifiedAt: '2026-10-28',
  });
}

const sourceList = [
  createReference({
    id: 'truenicks',
    authors: 'TrueNicks',
    year: null,
    title: 'Frequently Asked Questions',
    publisher: 'TrueNicks',
    url: 'https://www.truenicks.com/faq',
    type: evidenceTypes.industryMethod,
    summary:
      '介绍如何比较种牡马与特定母父组合相对于其他配合的 stakes 胜马表现。',
    limitations:
      '专有评分方法，不等于本站的胜马率、重赏马比例或 A/B 比较。',
    mobile: {
      authors: 'TrueNicks',
      title: '配合相性方法',
      publisher: 'TrueNicks',
    },
  }),
  createReference({
    id: 'dosage',
    authors: 'BRISnet',
    year: null,
    title: 'Explanation of Dosage',
    publisher: 'Bloodstock Research Information Services',
    url: 'https://www.brisnet.com/cgi-bin/static.cgi?page=expdosage',
    type: evidenceTypes.industryMethod,
    summary:
      'DP 按 Brilliant、Intermediate、Classic、Solid、Professional 五类汇总指定祖先。前四代依次赋予 16、8、4、2 点；跨两类祖先分摊点数。DI 比较速度端与耐力端，CD 表示加权重心。',
    limitations:
      '这是传统血统模型，依赖祖先名单与分类，不是基因检测，也不能单独预测能力。页面祖先名单数量为历史版本。',
    mobile: {
      authors: 'BRISnet',
      title: 'Dosage 权重与解析',
      publisher: 'BRISnet',
    },
  }),
  createReference({
    id: 'ishige2026',
    authors: 'Taichiro Ishige et al.',
    year: 2026,
    title:
      'Genetic diversity and genomic inbreeding trends in the Japanese Thoroughbred population',
    publisher: 'Journal of Equine Science',
    url: 'https://www.jstage.jst.go.jp/article/jes/37/3/37_2607/_article/-char/ja',
    doi: '10.1294/jes.37.77',
    type: evidenceTypes.peerReviewed,
    summary:
      '比较日本不同出生年的 SNP 与连续纯合片段（ROH），观察到遗传多样性略降、基因组近交上升。',
    limitations:
      '研究对象是群体遗传结构；不能用某个五代 Cross 推算单马的 ROH 或赛绩。',
    mobile: {
      authors: 'Ishige et al.',
      title: '日本纯血马遗传多样性',
      publisher: 'J. Equine Sci.',
    },
  }),
  createReference({
    id: 'hill2022',
    authors: 'Emmeline W. Hill et al.',
    year: 2022,
    title:
      'Inbreeding depression and the probability of racing in the Thoroughbred horse',
    publisher: 'Proceedings of the Royal Society B',
    url: 'https://www.pure.ed.ac.uk/ws/files/285856215/rspb.2022.0487.pdf',
    doi: '10.1098/rspb.2022.0487',
    type: evidenceTypes.peerReviewed,
    summary:
      '研究发现基因组近交、尤其较长 ROH，与较低的出赛概率有关。',
    limitations:
      '主要结局是是否出赛，不是某个祖先的重复能否提高胜率。研究群体不能直接替代本站产驹。',
    mobile: {
      authors: 'Hill et al.',
      title: '近交与出赛概率',
      publisher: 'Proc. Royal Soc. B',
    },
  }),
  createReference({
    id: 'todd2018',
    authors: 'Evelyn T. Todd et al.',
    year: 2018,
    title:
      'Founder-specific inbreeding depression affects racing performance in Thoroughbred horses',
    publisher: 'Scientific Reports',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5906619/',
    doi: '10.1038/s41598-018-24663-x',
    type: evidenceTypes.peerReviewed,
    summary:
      '澳洲纯血马的血统分析显示，不同奠基祖先相关的近交效应并不一致；较小基因组子样本未检出整体关联。',
    limitations:
      '血统近交系数、SNP 与 ROH 不是同一指标；小样本及未控制的训练等环境因素限制解释。',
    mobile: {
      authors: 'Todd et al.',
      title: '奠基祖先近交效应',
      publisher: 'Sci. Rep.',
    },
  }),
  createReference({
    id: 'hill2002',
    authors: 'E. W. Hill et al.',
    year: 2002,
    title:
      'History and integrity of thoroughbred dam lines revealed in equine mtDNA variation',
    publisher: 'Animal Genetics',
    url: 'https://www.tbheritage.com/GeneticMarkers/HillAnimalGenetics.pdf',
    doi: '10.1046/j.1365-2052.2002.00870.x',
    type: evidenceTypes.peerReviewed,
    summary:
      '以线粒体 DNA 核对传统母系，发现部分血统记录与母系遗传关系不一致。',
    limitations:
      '牝系编号用于追溯母系历史，并非遗传能力评分；本研究没有核验本站各匹马的 DNA。',
    mobile: {
      authors: 'Hill et al.',
      title: '牝系与线粒体 DNA',
      publisher: 'Animal Genetics',
    },
  }),
  createReference({
    id: 'inoue2022',
    authors: 'Sota Inoue',
    year: 2022,
    title:
      'Influence of broodmare aging on its offspring’s racing performance',
    publisher: 'PLOS ONE',
    url: 'https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0271535',
    doi: '10.1371/journal.pone.0271535',
    type: evidenceTypes.peerReviewed,
    summary:
      '日本赛马样本中，控制种牡马质量及其他因素后，母龄与子代赛绩的关系减弱或有限；配种选择有助于解释表面差异。',
    limitations:
      '观察性研究，不能据此断言母龄没有影响，也不能把分组胜率解释为遗传因果。',
    mobile: {
      authors: 'Inoue',
      title: '母龄与子代赛绩',
      publisher: 'PLOS ONE',
    },
  }),
  createReference({
    id: 'sharman2022',
    authors: 'Patrick Sharman, Andrew J. Young & Alastair J. Wilson',
    year: 2022,
    title:
      'Evidence of maternal and paternal age effects on speed in thoroughbred racehorses',
    publisher: 'Royal Society Open Science',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9532991/',
    doi: '10.1098/rsos.220691',
    type: evidenceTypes.peerReviewed,
    summary:
      '英国赛马记录的同一亲本内比较显示，父龄、母龄增加均与子代速度下降有关。',
    limitations:
      '研究地区、结局和模型不同于日本奖金研究；不支持给所有母马规定统一的最佳生产年龄。',
    mobile: {
      authors: 'Sharman et al.',
      title: '亲本年龄与速度',
      publisher: 'Royal Soc. Open Sci.',
    },
  }),
  createReference({
    id: 'jairs2017',
    authors: 'Julie Witt · JAIRS 译',
    year: 2017,
    title:
      '繁殖牝馬の将来の成功を左右する出生順についての研究（アメリカ）',
    publisher: 'JAIRS / The Blood-Horse',
    url: 'https://www.jairs.jp/sp/contents/w_news/2017/12/6.html',
    type: evidenceTypes.industryReport,
    summary:
      '讨论雌驹自身的出生顺序与日后作为繁殖母马的子代成绩，并介绍母马质量和样本选择问题。',
    limitations:
      '行业报道，非同行评审论文；其后代繁殖表现不能直接当作本马竞技成绩的结论。',
    mobile: {
      authors: 'JAIRS',
      title: '出生顺序与繁殖表现',
      publisher: 'JAIRS',
    },
  }),
  createReference({
    id: 'fawcett2021',
    authors:
      'Jeffrey A. Fawcett, Hideki Innan, Takeru Tsuchiya & Fumio Sato',
    year: 2021,
    title:
      'Effect of advancing age on the reproductive performance of Japanese Thoroughbred broodmares',
    publisher: 'Journal of Equine Science',
    url: 'https://pubmed.ncbi.nlm.nih.gov/34220269/',
    doi: '10.1294/jes.32.31',
    type: evidenceTypes.peerReviewed,
    summary:
      '日本配种记录显示，活产率与母龄、初次配种年龄及配种经历有关；持续留种的母马也存在选择差异。',
    limitations:
      '活产、受孕与产驹获胜是不同结局，不能用胜马率代替繁殖成功率。',
    mobile: {
      authors: 'Fawcett et al.',
      title: '母马繁殖与年龄',
      publisher: 'J. Equine Sci.',
    },
  }),
  createReference({
    id: 'onoda2014',
    authors: 'Tomoaki Onoda et al.',
    year: 2014,
    title:
      'An Approach of Estimating Individual Growth Curves for Young Thoroughbred Horses Based on Their Birthdays',
    publisher: 'Journal of Equine Science',
    url: 'https://www.jstage.jst.go.jp/article/jes/25/2/25_1402/_article/-char/en',
    doi: '10.1294/jes.25.29',
    type: evidenceTypes.peerReviewed,
    summary:
      '日本幼驹的生长曲线纳入出生日期与季节性补偿生长后，更贴近体重和体高记录。',
    limitations:
      '研究结局是生长，不是胜率；出生月份与竞赛表现的联系仍需考虑相对月龄、管理及参赛选择。',
    mobile: {
      authors: 'Onoda et al.',
      title: '出生日期与幼驹生长',
      publisher: 'J. Equine Sci.',
    },
  }),
  createReference({
    id: 'jbis-indices',
    authors: 'JBIS-Search',
    year: null,
    title: 'よくあるご質問：AEI・CPI',
    publisher: '日本軽種馬協会',
    url: 'https://search.jbis.or.jp/help/faq/',
    type: evidenceTypes.official,
    summary:
      'AEI 将每匹出赛产驹的平均奖金与同期整体平均比较。CPI 按相关同母兄弟姐妹的平均奖金衡量母群背景；JBIS 分综合、中央与地方统计。',
    limitations:
      '分子、分母和覆盖范围须一致。仅海外出赛的部分日本产马不计入 JBIS 指数，AEI/CPI 不是种牡马因果贡献。',
    mobile: {
      authors: 'JBIS',
      title: 'AEI 与 CPI 定义',
      publisher: 'JBIS',
    },
  }),
  createReference({
    id: 'hill2010',
    authors: 'Emmeline W. Hill et al.',
    year: 2010,
    title:
      'A Sequence Polymorphism in MSTN Predicts Sprinting Ability and Racing Stamina in Thoroughbred Horses',
    publisher: 'PLOS ONE',
    url: 'https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0008645',
    doi: '10.1371/journal.pone.0008645',
    type: evidenceTypes.peerReviewed,
    summary:
      '研究发现 MSTN 变异与最佳比赛距离相关，并在其他样本中验证。',
    limitations:
      '最佳比赛距离不等于群体 AWD。本站没有基因型数据，不能从胜距反推某匹马的 MSTN 类型。',
    mobile: {
      authors: 'Hill et al.',
      title: 'MSTN 与距离能力',
      publisher: 'PLOS ONE',
    },
  }),
  createReference({
    id: 'takahashi2015',
    authors: 'Toshiyuki Takahashi',
    year: 2015,
    title:
      'The effect of age on the racing speed of Thoroughbred racehorses',
    publisher: 'Journal of Equine Science',
    url: 'https://www.jstage.jst.go.jp/article/jes/26/2/26_1506/_article/-char/en',
    doi: '10.1294/jes.26.43',
    type: evidenceTypes.peerReviewed,
    summary:
      'JRA 草地与泥地资料按年龄、月份、性别和距离比较速度，观察到早期成长阶段的变化。',
    limitations:
      '较差表现马提前退出可能影响较高年龄组的平均值；同龄比较仍不能消除参赛选择。',
    mobile: {
      authors: 'Takahashi',
      title: '年龄与比赛速度',
      publisher: 'J. Equine Sci.',
    },
  }),
  createReference({
    id: 'jra-going',
    authors: 'JRA',
    year: null,
    title: '馬場状態およびクッション値に関する情報',
    publisher: '日本中央競馬会',
    url: 'https://www.jra.go.jp/keiba/baba/kaisetsu/',
    type: evidenceTypes.official,
    summary:
      '说明马场状态、含水率及草地缓冲值的含义和测量背景。',
    limitations:
      '场地类别并不包含全部跑道条件；同为草地或泥地也不能视为完全相同的竞赛环境。',
    mobile: {
      authors: 'JRA',
      title: '马场状态与缓冲值',
      publisher: 'JRA',
    },
  }),
  createReference({
    id: 'morioka',
    authors: 'Horse Racing in Japan',
    year: null,
    title: 'Morioka Racecourse',
    publisher: 'JRA / Horse Racing in Japan',
    url: 'https://japanracing.jp/en/racing/go_racing/local_racecourses/n07.html',
    type: evidenceTypes.official,
    summary:
      '盛冈同时设有泥地和草地跑道，地方赛事的场地分析需要把这类例外单独观察。',
    limitations:
      '赛马场设施说明不是赛绩数据来源，也不证明某匹马适合该场地。',
    mobile: {
      authors: 'Japan Racing',
      title: '盛冈跑道构成',
      publisher: 'Japan Racing',
    },
  }),
  createReference({
    id: 'nist-proportions',
    authors: 'NIST / SEMATECH',
    year: null,
    title: '7.2.4.1. Confidence intervals',
    publisher: 'e-Handbook of Statistical Methods',
    url: 'https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm',
    type: evidenceTypes.official,
    summary:
      '介绍比例的 Wilson 等区间方法，以及小样本下普通正态近似的局限。',
    limitations:
      '这是统计方法参考。赛马记录并非随机独立试验，同一匹马多次出赛及选择参赛会限制推断。',
    mobile: {
      authors: 'NIST',
      title: '比例与小样本区间',
      publisher: 'NIST',
    },
  }),
];

function indexReferences(sourceRecords) {
  const indexed = new Map();
  for (const reference of sourceRecords) {
    if (indexed.has(reference.id)) {
      throw new Error(`Duplicate reference id: ${reference.id}`);
    }
    indexed.set(reference.id, reference);
  }
  return Object.freeze(Object.fromEntries(indexed));
}

export const references = indexReferences(sourceList);

// Reading links stay visible. Refereed papers retain their complete records below each topic.
const jbisHorse = 'https://www.jbis.or.jp/horse/0001151936/';
const guides = {
  progeny: ['JBIS · 产驹名录', jbisHorse+'sire/progeny/'],
  record: ['JBIS · 产驹实绩', jbisHorse+'sire/record/'],
  pedigree: ['JBIS · 五代血统表', jbisHorse+'pedigree/'],
  family: ['JBIS · 牝系档案', jbisHorse+'pedigree/broodmare/'],
  years: ['JBIS · 世代与年次', jbisHorse+'sire/generation/thorough_s/'],
  indices: ['JBIS · 指数说明', references['jbis-indices'].url],
  central: ['JBIS · 中央平地指数', jbisHorse+'sire/generation/thorough_c/'],
  ranking: ['JBIS · 种牡马排行榜', 'https://www.jbis.or.jp/ranking/'],
  nicks: ['TrueNicks', references.truenicks.url],
  dosage: ['BRISnet · Dosage 说明', references.dosage.url],
  awd: ['BRISnet · 平均胜距', 'https://www.brisnet.com/cgi-bin/static.cgi?page=urexpl'],
  registration: ['JAIRS · 繁殖与血统登记', 'https://www.jairs.jp/contents/procedure/gaiyo.html'],
  mares: ['JAIRS · 母马繁殖记录', references.jairs2017.url],
  national: ['JAIRS · 全国配种统计', 'https://www.jairs.jp/contents/archives/2018/52.html'],
  going: ['JRA · 跑道与场地', references['jra-going'].url],
  morioka: ['Japan Racing · 盛冈赛马场', references.morioka.url],
};

function createTopic({ id, refs, sources, context, method }) {
  for (const referenceId of refs) {
    if (!references[referenceId]) {
      throw new Error(`Unknown reference ${referenceId} in topic ${id}`);
    }
  }

  return Object.freeze({
    id,
    refs: Object.freeze([...refs]),
    sources: Object.freeze(sources.map(key => guides[key])),
    context,
    method,
  });
}

function createTopics(definitions) {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(definitions).map(([id, definition]) => [
        id,
        createTopic({ id, ...definition }),
      ]),
    ),
  );
}

export const researchTopics = createTopics({
  nicking: {
    sources: ['nicks', 'record'],
    refs: ['truenicks', 'inoue2022'],
    context: '把同一位父亲与不同母父搭配，哪些组合已经跑出过赢家？先看这组有几匹马，再读它们的成绩。',
    method:
      '本站展示描述性统计，不计算 TrueNicks 评分。母马质量、配种选择和样本组成也可能造成组间差异，不能仅凭高胜率认定遗传相性。',
  },
  dosage: {
    sources: ['dosage'],
    refs: ['dosage'],
    context: '把祖先留下的血统点数从速度到耐力排开，就得到 DP。DI 和 CD 帮你看这匹马的家谱更偏向哪一端。',
    method:
      '传统 DI＝(B＋I＋C/2) ÷ (C/2＋S＋P)；CD＝(2B＋I−S−2P) ÷ 总点数。分母为零时不能给出有限 DI。这里只解释模型，保留本站已有来源与计算口径。',
  },
  cross: {
    sources: ['pedigree'],
    refs: ['ishige2026', 'hill2022', 'todd2018'],
    context: '同一位祖先有时会出现在家谱的两处。比如 3×4，指的就是第三代和第四代各遇到一次。',
    method:
      'SNP 是 DNA 位点变异，ROH 是连续纯合片段。本站五代 Cross 不提供这两类检测，也不能证明某个重复祖先提高能力。',
  },
  family: {
    sources: ['family'],
    refs: ['hill2002'],
    context: '从母亲一路向外祖母追溯，就是一条牝系。数字和字母能帮你认出同一家族的不同分支。',
    method:
      '传统编号不是遗传表现评分。线粒体 DNA 可帮助核对母系，但历史分类不等于已验证的单一遗传谱系。',
  },
  bms: {
    sources: ['record', 'nicks'],
    refs: ['truenicks', 'inoue2022'],
    context: '母父就是一匹马的外祖父。把产驹按母父家族放在一起，可以看出哪些母系带来了更多赢家。',
    method:
      '这些分组并未控制全部母马质量、配种决策、牧场和世代差异；本页比较不是母父遗传贡献的独立估计。',
  },
  maternalAge: {
    sources: ['registration', 'progeny'],
    refs: ['inoue2022', 'sharman2022'],
    context: '母马几岁时生下这匹小马？按母龄把产驹分开，可以看到各年龄段的出赛和夺胜情况。',
    method:
      '一项日本研究控制种牡马等因素后发现母龄效应减弱；英国速度研究仍观察到亲本年龄关联。本站分组不据此指定统一的最佳母龄。',
  },
  parity: {
    sources: ['mares', 'registration'],
    refs: ['jairs2017', 'fawcett2021'],
    context: '同一匹母马的第一胎和后来几胎，会留下怎样的赛场记录？切换口径，也能看到它们在血统登记册上的顺序。',
    method:
      '母龄与繁殖经历相互关联。JAIRS 报道还涉及雌驹日后的繁殖表现，不能直接用来解释本马胜率；未知胎次不作推定。',
  },
  reproduction: {
    sources: ['registration', 'family'],
    refs: ['fawcett2021'],
    context: '从母马的繁殖履历出发，看她何时产驹，又有哪些孩子走上了赛场。',
    method:
      '研究涉及活产率及留种选择。本站既有产驹目录不能作为全部配种尝试的分母，不据此新增受孕率或活产率估计。',
  },
  birthMonth: {
    sources: ['registration', 'progeny'],
    refs: ['onoda2014'],
    context: '同年出生的小马，到了初次出赛时也有月龄差。这里按配种和出生月份看看它们后来的成绩。',
    method:
      '日本研究支持将生日与季节纳入生长曲线，研究并未证明某个月出生必然更容易获胜；本站月份图展示关联，不是季节的因果效应。',
  },
  farm: {
    sources: ['progeny'],
    refs: ['nist-proportions'],
    context: '这些产驹在哪里出生？沿着牧场看下去，还能看到哪些马后来穿上了同一家俱乐部的彩衣。',
    method:
      '小样本比例更易波动，繁殖母群、采购与送训选择也不相同。统计参考只解释比例不确定性，不证明某个牧场或俱乐部的因果优势。',
  },
  indices: {
    sources: ['central', 'indices'],
    refs: ['jbis-indices'],
    context: 'AEI 以同期出赛马的平均奖金为 1，读出子嗣整体的赢奖表现。CPI 再带你看看，这些母马与其他种牡马所生的子嗣表现如何。',
    method:
      'AEI＝产驹平均奖金÷同期整体平均奖金；CPI 使用 JBIS 所定义的相关同母兄弟姐妹平均奖金与同一基准比较。本站展示来源指数，不重新计算，也不把两者之比当作遗传改良的因果量。',
  },
  awd: {
    sources: ['awd'],
    refs: ['hill2010', 'takahashi2015'],
    context: '把每一场胜利的距离放在一起取平均，就得到平均胜距（AWD）。草地与泥地分开看，更容易看出子嗣在哪段距离赢得多。',
    method:
      '本站按既有胜场口径求平均：胜场距离合计÷胜场数。年龄、场地与赛事安排影响可赢的距离；MSTN 研究提供背景，不能从本站 AWD 推定个体基因型。',
  },
  cohort: {
    sources: ['years'],
    refs: ['takahashi2015'],
    context: '让五个世代在同样的年龄碰面，再比较它们走过的赛程、赢下的比赛和累积的奖金。',
    method:
      '同龄累计取已完整经历所选年龄年度的世代，按每百匹产驹计算胜场。胜马率的分母是全世代产驹数。奖金以亿日元显示世代总额。AWD 取已知距离胜场的平均值，单位为米。胜马率细条的满格为 100%，其余指标以当前可比较世代的最高值为满格。各世代的观察年限和参赛机会会影响比较。',
  },
  market: {
    sources: ['years','national'], refs: [],
    context: '每年有多少母马来到社台与ドゥラメンテ配种？把它和社台、全日本的平均规模放在同一张图上，也能对照当年公布的配种费。',
    method: '全国与社台以该年有配种记录的种牡马为分母，按对应年度名册计算。',
  },
  club: {
    sources: ['progeny','record'], refs: [],
    context: '同一批产驹分散到了哪些俱乐部？从牧场追到彩衣，再看看它们的出赛与胜场。',
    method: '依最后确认的马主归类。',
  },
  milestones: {
    sources: ['record'], refs: [],
    context: '第一百胜、第二百胜，分别是在哪里跑出来的？点一个胜场节点，就能看到把家族带过这一站的马。',
    method: '按比赛日期累计胜场，中央、地方和总胜场各自计数。',
  },
  leading: {
    sources: ['ranking'], refs: [],
    context: '沿着年份看大鸣大放在榜上的位置，也可以翻到两岁马榜，看看早早崭露头角的子嗣。',
    method: '榜单沿用 JBIS 各年及分类的原始名次。',
  },
  growth: {
    sources: ['years','central'], refs: [],
    context: '有的世代早早赢下重赏，有的在年长后继续积累胜场。把年龄、奖金和获胜距离放在一起读，就能看见它们各自的成长节奏。',
    method: '按出生年分组，年龄阶段依已有赛绩统计。',
  },
  damsires: {
    sources: ['progeny','nicks'], refs: [],
    context: '哪些母父拥有最多的外孙，哪些家族的产驹赢得奖金最多？从这里可以逐个比较。',
    method: '以每位母父所对应的产驹分组。',
  },
  familySex: {
    sources: ['family'], refs: [],
    context: '这些牝系目前的赢家都出自同一性别。顺着母系往下读，可以看见这些赢家来自哪个家族。',
    method: '仅列已收录至少五匹产驹且已有胜马的牝系。',
  },
  clubPair: {
    sources: ['progeny','record'], refs: [],
    context: '选两家俱乐部，并排看各自的马有多少走上赛场，又有多少赢到了第二场、第三场。',
    method: '各项比例以所属俱乐部收录产驹数为分母，按最后确认马主分组。',
  },
  racingYear: {
    sources: ['record','years'], refs: [],
    context: '沿着赛季往下读，可以看见第一批子嗣登场，也能找到整个家族收获最多胜利的年份。',
    method: '按比赛发生年份汇总。',
  },
  graded: {
    sources: ['record'], refs: [],
    context: '每一站重赏胜利都有自己的名字和日期。顺着时间轴，可以找到这些赛场高光属于哪一匹马。',
    method: '同一匹马可以赢得多场重赏。',
  },
  racecourse: {
    sources: ['going', 'morioka'],
    refs: ['jra-going', 'morioka', 'nist-proportions'],
    context: '从日本的主场出发，沿着远征足迹去看这些马在哪里起跑、在哪里赢过。点选赛场，就能找到亲历那场比赛的马。',
    method:
      'JRA 分草地与泥地，NAR 以泥地为主并单列盛冈草地，海外保留具体出赛历程。赛程、跑道和参赛选择影响观测成绩；小样本胜率不代表稳定适性。',
  },
});
