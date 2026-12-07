# 界面设计约定

## 柔雾典藏

分析正文居中，最大宽 1120px。列表、图表和完整档案使用各自的阅读密度。侧栏宽 220px，收起后为 64px；窄屏通过顶栏打开导航。搜索、列表布局、详情和原始数据表均保留键盘入口。

| 表面 | 浅色 | 深色 |
| --- | --- | --- |
| 画布 | `#F5F5F7` | `#161618` |
| 主卡片 | `#FFFFFF` | `#202024` |
| 抬升层 | `#FFFFFF` | `#2A2A30` |
| 正文 | `#1D1D1F` | `#F5F5F7` |
| 交互强调 | `#C42B45` | `#F46B82` |

`styles/tokens.css` 定义表面、墨色、发丝线、控件和动效。数据表面用微影与 5% 的浅色细边或 8% 的深色高光分层。侧栏、资料顶栏与图表提示使用半透明材料，模糊 20px、饱和度 180%。正文区域使用实色，以便读数。

`library-segments` 使用真实按钮保存每个选项的名称、焦点与选中态。共用底板按按钮的实际宽度和平面位置移动，响应换行、主题与窗口变化。键盘焦点显示绯红柔光，高对比模式使用系统焦点色。动效缓动为 `cubic-bezier(.22,1,.36,1)`，减少动态时滑块、进度与读数直接切到终态。

五个出生世代在桌面并排，手机分成两列。每张卡显示年份、所选指标、相对长度和有来源的代表马。切换指标会从当前画面上的读数平滑过渡；缺失数据或未满比较年龄显示缺值。点击世代打开相应产驹列表。

表面层次参照 Apple 的材料规范与 GlassKit，数据卡片参考 Tremor 与 shadcn 的面积图和 BarList，缓动参考 Motion。本站由原生 HTML、CSS、ESM 与 ECharts 实现。[Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials) · [GlassKit](https://github.com/JUNGHERZ/GlassKit) · [Tremor BarList](https://www.tremor.so/docs/visualizations/barlist) · [shadcn Area Charts](https://ui.shadcn.com/charts/area) · [Motion Easing](https://motion.dev/docs/easing-functions)

## 1. Racing Domain Semantics

此次方向以真实 netkeiba 手机版资料页为参考，保留马名→基本信息→父母关系→人物→赛绩的阅读习惯。本站是独立研究项目；参考网站的 Logo、照片与页面代码不用于产品界面。观察证据、页面地址及前后截图见 [设计方向验证](qa/design-direction/README.md)。

| 语义层 | 单一维护位置 | 约定 |
| --- | --- | --- |
| 通用 UI | `styles/tokens.css` | 丝绒绯红与中性表面 |
| 赛事等级 | `chart-colors.js: grades` → CSS `--grade-g*` | G1 #367DB9、G2 #C42B45、G3 #31876C |
| 所属 | `styles/racing.css` | 美浦暖粉／红字，栗東浅蓝／蓝字；地方中性、海外中性虚线 |
| 血统关系 | `styles/racing.css` | sire 浅蓝、dam 粉、BMS 浅粉；分别提供深色主题 token |
| 母父分类 | `chart-colors.js: bms` | Northern Dancer #8468CA、Sunday Silence #3489AD、Native Dancer #D38A3B、Nasrullah #C45D92、Turn-to #3B9D80、Other #7C899B |
| 出生世代 | `chart-colors.js: crops` | 2018 #3B74B8、2019 #6D5BD0、2020 #D14363、2021 #E08E36、2022 #2E9E7A |

`src/racing-ui.mjs` 提供 gradeClass、raceLabel、affiliationBadge、achievementBadge。等级标签统一圆角 10px；等级标签根据浅深色表面调和文字和底色。标签不仅靠颜色，始终显示文字。最高成就读取既有字段；赛事等级仅从明确的等级注记显示，不能由比赛名称推断胜利。Jpn、障碍等级及未知值保留原文／中性标签，不降为 G3。时间线优先显示原始赛事等级，而非覆盖为归并等级。

## 2. Application Interaction

使用 macOS 工具式侧栏、搜索、检查器和分段控件。通用控件圆角 12px、资料分组 16px、大面板 20px、所属 pill 全圆角。按钮保持 hover、pressed、focus-visible 与原生 disabled 反馈；分段按钮用 aria-pressed 描述真实状态。减少动画偏好由公共样式处理。

`src/profile-model.mjs` 将来源字段组织成 Identity、Pedigree、Racing、Breeding。`src/horse-profile.mjs` 的专用组件从模型渲染身份、母系、母父、牝系、兄弟姐妹、赛绩、原始赛果和繁殖记录；不再创建或搬动旧 detail-grid，不使用中文标签作为内部字段键。母父关系色与母父系分类色分开。

快速查看保留侧面抽屉。完整档案最大宽 1120px，宽屏左侧是身份、母系与相关人物，右侧是近况、竞技和繁殖，手机按单列阅读。Hero 的日文马名优先使用日文明朝体，与照片顶对齐。竞技表现使用年度、场地与距离三个选项，点击数据条可筛选下方逐场赛绩。URL 保留 `profile=full` 和马匹 ID。

## 3. Research Visualization

每个分析页末尾设「数据口径与来源」。图表的出处、分母、统计限制和研究引用可在同一个入口查阅。主图直接显示必要的单位、配色与数据标签。趋势图使用柔和曲线和渐变，分类比较使用圆角条。悬停可聚焦单系列。原始定义与对照仍由 `src/chart-context.mjs` 集中维护。

必须区分独立产驹与重复出赛、全部产驹与有效记录、总量与比例、获胜距离与所有出赛距离。AEI 以同期平均为基准；Cross 组合可以重叠；俱乐部按当前马主归属；排名与 Top 10 不代表完整分布；各世代观察时间不同。详细公式、原来源及更新时间继续以页面方法说明及 `data/analytics/methodology.json` 为准。

新增图表时同步添加 context 条目并运行浏览器覆盖检查。不得为填满图表而将缺失数据补零，或改变六大母父系映射。

## 链接与研究引用

链接按用途而不是标签元素区分。站内资料与筛选下钻使用绯红交互色和右箭头；研究文献使用中性正文色、下划线及外链箭头；原始数据使用较小灰字、点状下划线和外链箭头。每个渲染点必须直接写入 `data-link-purpose="drill|research|source"`，由 CSS 统一呈现；不在全局扫描 DOM、不替换已有箭头文字，也不叠加额外可访问标签。

研究说明默认只显示一段简短语境，完整内容放在原生 disclosure 中。600px 以下展开引用时，每条先显示作者／年份与“中文短题 · 期刊缩写”两行；完整题名、摘要、DOI 和局限进入独立的“深入研究依据”二级 disclosure。桌面保持完整文献行。研究文献通过 `src/research-references.mjs` 统一维护，不能在页面中另加一套无法追溯的引用列表；同一研究说明不在主分析与 A/B 工具中重复出现。

## 研究探索交互

快捷筛选是低视觉重量边框 chip；手机外层按钮至少 44px 高，内部可见标签约 24px。筛选操作与 G1/G2/G3 资料 badge 使用不同组件。

分析入口遵循“研究问题 → 样本与表现 → 比较 → 原始产驹”。同龄图排除未完整年度；血统与生产图分别编码样本数量和比例，提供 A/B 选择器处理重合点与键盘操作。历史图表作为补充证据，不能仅因折叠或加说明就声称已重设计。

手机地图默认关东区域，提供全国与其他区域、JRA/NAR/全部、缩放平移、重置及列表。单场标记 26px，投影间距不足 30px 的点合并成显示数量的 36px 聚合标记；点击后放大并提供名称选择。列表是更大的触控替代入口。颜色和形状提示体系，大小不代表胜率；选中详情显示出赛分母、小样本提示与对应独立产驹。
