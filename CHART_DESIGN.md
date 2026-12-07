# 资料库图表

出生世代使用固定宝石色。2018 深海蓝 `#3B74B8`、2019 靛紫 `#6D5BD0`、2020 玫瑰红 `#D14363`、2021 琥珀 `#E08E36`、2022 翠绿 `#2E9E7A`。六个母父系的色标同样由 `chart-colors.js` 提供，筛选或排序不会改变颜色。图例同时显示文字，图面数字与说明使用主题墨色。

## 读数方式

| 问题 | 图形与交互 |
| --- | --- |
| 五个出生世代如何比较 | 五张卡共用一套指标与尺度，保留年份、代表马与列表入口。手机排两列。 |
| 哪些母父系、牧场或赛马场规模更大 | 横向胶囊条，名称与末端数值对齐。并列柱统一在提示层显示数值和样本量。 |
| 年度指数、名次及配种费怎样变化 | 轻面积曲线标出逐年观测值。排名保持反向轴，缺失年份留断点。配种费以各年公布报价为准，连线用于阅读年度变化。 |
| 母父系与俱乐部构成如何变化 | 叠加条保留固定分类色，原始匹数可在提示中读取。 |
| 生产牧场与俱乐部有何联系 | 桑基图用流宽表示产驹匹数。流线与俱乐部节点取马主胜负服主色，牧场节点用中性色。悬停时相邻路径亮起，其他路径淡出。 |
| 产驹通常在哪些距离取胜 | 三张卡分别展示全部、草地与泥地胜场的平均胜距，共用 1,000–3,000 米标尺。按实跑与血统百分位之差分成偏长途、偏短途两榜，可分别展开全部样本。 |
| 哪些配合跑出了好成绩 | Nicking 矩阵按胜马率、重赏马率、每匹奖金展示相对全库的倍数，用浅青至深蓝表示数值。 |

数量与比例使用分开的坐标尺度。近交祖先可重复归属。未知分母保留缺失值。当前分析页底部的「数据口径与来源」提供统计定义、限制与原始 JSON 数据。专题出处和论文紧跟相应标题。产驹明细可从首页导出 CSV。

## 外观与动态

`chart-design.js` 负责统计结构。`src/chart-materials.mjs` 为普通图与研究图统一应用玻璃提示层、稀疏虚线标尺、圆角条、单调方向约束的平滑曲线与轻渐变。悬停系列时其他系列降至 30% 透明度。ECharts 在同一画布上更新，保留数据键与原始点击行为。用户选择减弱动态时，数字、图形和提示直接呈现最终状态。

卡片层次与动效节奏参考 [Apple Materials](https://developer.apple.com/design/human-interface-guidelines/materials)、[GlassKit](https://github.com/JUNGHERZ/GlassKit)、[Tremor](https://github.com/tremorlabs/tremor)、[shadcn Area Charts](https://ui.shadcn.com/charts/area) 和 [Motion](https://github.com/motiondivision/motion)。页面使用原生 HTML、CSS、ESM 及 ECharts。

胜负服映射覆盖本站 25 家俱乐部。配色用单一屏幕色近似多色彩衣的代表色，节点旁保留全名。同一家俱乐部在总览与筛选视图中共用色值。[JRA 胜负服说明](https://www.jra.go.jp/kouza/yougo/w383.html) · [京都马主服变更](https://kyoto-tc.jp/blog/kyoto-tc/silkchange/) · [Blooming 招募目录](https://bhc-prd-public-files.s3.ap-northeast-1.amazonaws.com/catalogs/2025/BloomingHorseClub2025.pdf#page=44) · [友駿马主服色](https://keibadb.o0o0.jp/owner/o0000j900162/) · [大樹](https://dir.netkeiba.com/keibamatome/detail.html?no=3010) · [ラフィアン](https://dir.netkeiba.com/keibamatome/detail.html?no=3011) · [ゴールド](https://umanity.jp/racing/database/owner.php?owner_id=074788) · [フクキタル](https://dir.netkeiba.com/keiba/news/news_preview.html?no=274882)
