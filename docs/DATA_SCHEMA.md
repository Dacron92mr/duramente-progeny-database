# 数据所有权与更新

## 不能把所有 JSON 当成生成文件

| 文件 | 所有权及更新方式 |
| --- | --- |
| `data/horses.json` | 稳定收录清单 + 人工核验字段 + 允许同步的生涯资料；不是可任意重建的缓存 |
| `data/horses/<id>.json` | 同一匹马的 `horse`、`races`、`stud`、`sources`；含来源及人工补充记录 |
| `data/summary.json` | 列表数量、当前资料 facets 与保留的 curated 历史 facets；`build_summary.py` 只重建 catalogue-owned 字段 |
| `data/analytics/overview,sire_profile,crops,bms_lines,broodmare_sires,breeders,racecourses,distance_surface,dam_age.json` | `rebuild_synced_analytics.py` 从清单和比赛记录派生，保留既有扩展元数据 |
| `annual_progeny_performance.json` | 混合：比赛派生统计 + 独立权威年度奖金系列；重建明确保留旧 `earnings*` 字段 |
| `awd.json`, `chart_insights.json` | 专用 builder 重建；与生涯、比赛及场地统计核对 |
| `sire_market,leading_sire_history,leading_sire_top10,sire_category_rankings,pedigree,dosage.json` | 人工整理或专用流程维护；同步校验要求保持不变 |
| `sire_indices.json` | 独立 JBIS 种牡马汇总页同步；不是本站重新估算的 AEI/CPI |
| `methodology.json` | 口径及数据更新日；完整复核全库后更新日期，增量复核另记在 sync_meta.json |
| `broodmare_produce_records.json`, `broodmare_parity_*`, `analytics/parity.json` | 繁殖与胎次研究资料/审计快照；不属于普通赛果同步输出 |
| `data/horse_news.json`，`data/horse_news/<分片>.json` | 前者收录已核消息，后者由更新履历构建器按马匹生成。来源发布日期与已确认的事项发生日分别保存，预定事项另存 `scheduled_for` |
| `.github/sync/race_refresh.json` | 保存逐马复核进度、已查与待核的官方出赛线索、当月成功复核日 |
| `data/sync_meta.json`，`data/news_sync_meta.json` | 分别记录赛绩与近况采集的最近尝试、成功时间、范围及各来源状态 |
| `graded_siblings.json`, `horse_photos.json`, `analytics/covering_months.json` | 对应专用 `build_*` 脚本，运行前先查看脚本输入与 `--help` |

`rebuild_synced_analytics.py` 不会重建整个 `data/`。不得删掉“未被 builder 输出”的文件。原始赛果和人工核验资料保留不变；有来源的分类修正在派生层应用。

`build_summary.py` 更新总马数、JBIS/netkeiba 身份数、年份、性别、当前所属、颜色、牧场、母父、牝系、母龄、母父系、成就和繁殖状态 facets。`trainers`、`owners` 及未知扩展字段保留原值；历史练马师/马主筛选由 `career_history.json` 在现场生成，不拿当前清单静默覆盖历史口径。

## 标识、空值与名称

- `id` 是本地稳定标识，详情路径和深链接依赖它；`netkeiba_id`、`jbis_id` 为来源标识。保留字符串及前导零。
- `name` 为原始日文名称；`name_en`、`hkjc_name_zh` 有可靠资料才填写。
- `search_aliases` 保留既有简称、简体别名等，不能作为官方译名显示。
- 列表日文为主、英文及官方香港译名为次；缺少英文或译名时省略该部分。
- `null`／缺失／空字符串不是零。奖金零表示已知零；展示空缺为 `—`，CSV 空缺为空单元格。
- 无主要胜鞍、无比赛记录、未命名、注销、退役是不同含义，不能互相推导。
- 清单的 `major_win` 保留来源原文，`major_win_grade` 是这场胜鞍的赛事等级。完整核验索引 `data/major_win_evidence.json` 按本站马匹 ID 保存，里面的 `race_ids` 对应本马详情中的第一名记录。同名胜场在几个年度重现且等级一致时保留所有匹配编号。地方赛事附加说明可含官方 `source_url`。赛后同步会随资料更新重算，全库复核使用 `python3 scripts/build_major_win_grades.py`。
- 紧凑表格奖金优先 netkeiba、缺失时回退 JBIS；排序仍使用原有 netkeiba 字段语义。CSV 分列导出两来源数值。

## 官方香港译名的扩展结构

在列表对象与详情 `horse` 中兼容以下可选字段：

```json
{
  "hkjc_name_zh": "領銜",
  "hkjc_name_source_url": null,
  "hkjc_name_source_date": null
}
```

这是结构示意，空来源不代表核验了某网页。新增或更正译名时必须查证 HKJC 官方资料；仅填写实际查阅的 URL 和日期（`YYYY-MM-DD`）。既有译名不因缺少来源元数据而被替换或删除；不要为补 schema 批量修改所有记录。新增别名写入 `search_aliases`，不要混入官方译名字段。

更新一个马匹时同时核对列表与详情；来源证据进入 `sources`。若变动影响统计或 facets，分别运行相关 builder 和核对 `summary.json`，检查 diff 后再提交。

## 登记状态问题（已确认，未自动迁移）

审计时 `sex` 独立字段有牡、牝、セン；`status` 同时存在 `現役`、`抹消`、`現役外`、`牡`、`牝`、`牡7歳` 等值。这些信息来自不同资料口径。

建议未来新增可选结构：`registration_status = { raw, normalized, source, source_url, observed_at }`。只有来源明确时填 `normalized`，例如 `active` 或 `deregistered`；其余为 `unknown`。`抹消` 仅表示相应登记注销，不自动等于全球退役；性别年龄字符串不表示现役。保留 `status` 原值及独立 `sex`，不要按年龄推断状态。

`achievement_class` 保留原库分类，快捷 G1/G1–G3 仅比较既有分类字符串。不能将 Jpn、JRA、地方和国际分级重新等同；具体赛事体系以比赛记录和来源为准。

## 原有同步安全机制

`weekly_sync.py` 在临时目录抓取、合并、重建、校验，只有指定 `--apply` 且校验成功才覆盖数据。保护马匹集合、已知奖金、完整历史及人工统计。赛绩工作流推送时若主线已前移，会从新主线重新规划、核验并重建派生索引。近况工作流也会把本轮线索或已审投稿在新主线上重放。两张页面共用 `data/static-version.js` 的资料版本。动态归档另取精选摘要中的 `archive_version`，新闻单独更新时也会切换到新的完整归档。

### 赛绩同步告警

当 netkeiba 返回 HTTP 401、403、429 或明确的访问挑战页时，同步报告会记录具体原因。若这是本轮唯一故障，旧赛绩与轮转队列保持原样，`data/sync_meta.json` 记录暂停状态和连续受限次数。最近一次成功核对的时间、核对及更新匹数仍可在首页与更新履历查看。

赛果定时核对由维护者的 Mac 执行，每次运行写入本机日志。GitHub Actions 的 Race data sync 供手动排障与复核。成功完成一次赛绩核对后，连续受限次数归零。

### JBIS queue state

`.github/sync/state.json` 使用 `schema_version: 2` 的 JBIS 队列状态。`completed_ids` 只记录本周期成功的档案，`pending_ids` 记录尚未尝试的档案，`failed` 记录需要优先重试的马匹及失败次数、错误和时间。批次通过校验并完成数据发布后才原子写入新状态。

旧版只含 `jbis_cycle` / `jbis_cursor` 的状态不能证明 cursor 前的档案是否成功，因此会保守地迁移为“全部档案重新排队一次”，并保留旧 cycle/cursor 作为迁移说明。周期未完成时跨月继续原周期；只有完整周期结束后才在下一月创建新周期。

## 探索派生数据与指标

新增 `data/analytics/racecourse_population.json`：`horse_ids` 为各场有正式名次记录的独立产驹 ID；`starts/wins/top3` 按原有效出赛规则计数。由 `scripts/build_racecourse_population.py` 生成，接入 `rebuild_synced_analytics.py`；逐场与原 racecourses.json 对账，不替换原聚合。

Profile：原始记录全部保留，比例分母仅为 finish 是正整数的记录，胜为 1、前三为 1–3。按日期年份、明确场地和已知米数分组；未知单列。距离为 ≤1200、1201–1600、1601–2000、2001–2400、>2400m。取消、未完成和名次缺失不补零，不从赛事名推断等级晋升；原表可恢复全部记录。

工作区比例：原生涯文字中胜数大于零的已确认胜马，或原 G1/G2/G3 分类产驹，除以当前组全部产驹。战绩未解析数另报，不解释为未知记录已失败。分组使用原字段精确值，不重写历史牧场归一化统计。同龄图直接使用 crop_development 原指标，只纳入出生年加所选年龄小于快照年份的完整年龄年度。

Cross 文字解析支持同一祖先后以逗号、分号、顿号或日文全角标点分隔的多个位置组合，同时兼容现有以空格开始的下一祖先格式。每个位置组合作为独立 Cross 记录；祖先名不得包含 `S/M` 代际位置或分隔符。解析器回归锁定当前 726 匹产驹的结构化输出，避免格式修复改变现有分析含义。

## 退役后记录、黑体资格与场地修正

- `post_racing_careers.json`：人工核验。以本地 ID 与 netkeiba ID 双重匹配；事件保存日期、角色、`confirmed` / `announced`、摘要、当时所属及来源。不从注销推定职业，不要求存在繁殖记录。
- `sibling_race_designations.json` 的 `international` 逐匹保存同母身份来源、出生年、当地比赛日、地区、名次、级别和赛果链接。外部马优先用 `netkeiba_id`，无对应编号时用含母马编号和出生年的 `catalogue_id`。海外 Listed 必须附当年编目或明确标示 [L] 的拍卖目录。`international_checked_at` 只记录补充核查日期。
- `verified_siblings.json` 保留原有同母调查和补充资料。`black_type_siblings.json` 另合并库内 JRA 平地分级赛、Listed 和可确认的国际分级赛前三。按母马编号、赛马编号与比赛日期去重，冠军优先，同类别按 G1、G2、G3、Listed 排列。查看档案时排除本马。资料不足的母马保留核查状态。
- `post_racing_careers.json` 中与新闻相连的去向用 `event_kind` 区分正式履历和日常近照。`second_careers.json` 分别提取最新有效配种和实际生产，未登记配种的入繁消息可另存 `placement_year`、`placement_farm` 与 `placement_source`。
- `surface_classifications.json`：合成跑道证据目录。`race-surfaces.mjs` 与 `analytics_core.effective_surface` 采用同一精确场名规则；回归测试核对两种实现与目录一致。原始场地不改写，派生记录保留 `source_surface`。
- `racecourses.overseas_history`：精简的逐场投影，保留马匹 ID、日期、赛事、结果与链接，补充经核验的国家/地区及赛马场名。包含无正式名次记录；汇总比例仍只采用正式名次。首尔、约克原“其他”归类已修正为海外。

证据、影响与覆盖边界见[本轮审计](qa/post-merge/REVIEW.md)。
