# 开发与维护

## 本地运行

需要 Python 3 和 Node.js 22+。网站本身无需安装依赖或打包。

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

打开 `http://127.0.0.1:8765/`。修改文件后刷新页面。不要使用 `file://`。

## 验证

```sh
node --check app.js
for file in src/*.mjs; do node --check "$file"; done
node --test tests/*.test.mjs
node scripts/verify_chart_colors.cjs
node scripts/verify_sankey.cjs
node scripts/verify_chart_design.cjs
node scripts/verify_horse_relatives.cjs
node scripts/verify_research_charts.cjs
python3 scripts/verify_chart_insights.py
python3 -m unittest discover -s scripts/tests -v
git diff --check
```

浏览器测试是唯一新增的开发依赖，生产站不加载它。用 pnpm 锁文件固定版本：

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm test:browser
pnpm test:references
```

先保持上面的静态服务运行。已有 Chrome 可用 `CHROME_PATH` 指定路径；`TEST_BASE_URL` 可验证项目子目录；`TEST_OUTPUT_DIR` 可指定截图目录。默认生成 `test-results/`，已忽略。`test:references` 额外检查 14 个研究主题、桌面与两行移动引用、二级研究解读、显式链接用途、无重复箭头及动态资料抽屉。测试不更新 JSON。

CI 分两个 job：`checks` 执行数据、脚本和纯函数检查；`browser-regression` 在本地 HTTP 服务上运行主界面、Profile、研究和引用四处 Playwright smoke。浏览器 job 使用锁定的 Playwright 版本与 Chromium，不访问外部论文站点；失败时上传 `browser-regression-diagnostics` 截图。

## 常见改动

- **加筛选**：`src/state.mjs` 增加字段和 `FILTER_META`；HTML 添加对应 label/select；在 `filtering.mjs` 的字段映射或明确谓词中实现；`app.js` 同步控件、事件和 `horseQuery()`；补组合筛选和 URL 测试。
- **加列**：HTML 表头和 `progeny-renderer.mjs` 同时修改；详细字段标 `.detail-only`；调整 `styles/progeny.css` 宽度，并决定是否加入 `csv.mjs` 的固定 schema。不要更改所有 `table` 的全局宽度。
- **加图**：数据处理先说明来源、样本和分母；保持对应分析页定义；使用 `renderChart()` 和 `chart-colors.js`。纯计算用稳定样本测试，浏览器核对手机、主题、放大和下钻。
- **改主题**：颜色优先修改 `styles/tokens.css`。图表依赖 `chartThemeColors()` 与主题控制器，主图和放大图都需验证。所有语义色仍由 `chart-colors.js` 管理。
- **改马匹资料/译名**：遵循 [DATA_SCHEMA.md](DATA_SCHEMA.md)，先查证，再核对清单、详情、来源和统计，不直接覆盖全部 JSON。
- **改搜索交互**：输入阶段使用 180ms debounce，并只创建一个搜索 session；后续字符以 `replaceState` 更新，避免 Back 键逐字符回退。浏览器回归需覆盖快速输入、清空和前进/后退恢复。

## CSV

导出的是**全部当前筛选结果，按当前排序**，不受页码或紧凑/详细显示影响。固定列见 `src/csv.mjs::CSV_COLUMNS`，包含 ID、三种名称、基础/血统/人员资料、两个来源奖金、胜鞍、生涯与繁殖类型。UTF-8 BOM + CRLF，所有字段引号转义，公式起始字符前加单引号。原始数据不修改。

## GitHub Pages 与 PR

保留根目录静态架构和 `.nojekyll`；根目录及所有新 `src/`、`styles/` 文件必须一起发布。所有入口资源用相对路径，兼容 `/duramente-progeny-database/`。ECharts 仅首次进入分析时从 jsDelivr 加载。

在独立分支提交并创建 PR。CI 通过不等于正式站已更新；合并后还需查看 Pages 部署结果及公共网址。此次重构创建审阅 PR，不自动合并。

### 本机赛果同步

在维护者的 Mac 上，从干净的 `main` 工作目录运行 `bash scripts/install_local_sync_launchd.sh` 安装登录用户的定时任务。每周日、周一、周四本地时间 11:00 运行。周日补齐周六的 JRA 赛果，周一核对周日赛果，周四跟进周中 NAR 地方赛。每轮也核对近期出赛，从 netkeiba 复核逐场赛绩。若 Mac 在预定时间休眠，launchd 会在唤醒后补跑一次。执行账户需要能读取仓库、向 `origin/main` 推送，并能使用安装了 `pdfminer.six` 的 Python 3。

周日、周一核对前一天赛果时，若 JRA 汇总表尚未发布，按 JRA 当日赛程查找 netkeiba 完赛页。只将编号、马名和年龄核对通过的参赛马加入复核队列，待逐马记录对上场次及名次后入库。

部分 JRA 成绩表的文字编码会导致马名无法读取。脚本识别到这种乱码后，会按 JRA 的日期、赛场和场次从 netkeiba 大鸣大放产驹出赛表中找出待查马匹。只有逐马静态和动态赛绩都含有该赛事编号，且核对通过，才会更新档案。如果出赛表也还没更新，再按 JRA 赛程逐日逐场回查相应赛场的 netkeiba 完赛页。地方赛继续用 NAR 核对。备用名单未覆盖整个日期范围时保留上次完整核对日期，下轮继续补查。其他解析错误仍会中止发布。

近况采集遇到临时网络错误时，马名检索最多重试两次。访问受限时停止重试。待审线索经核实后才进入公开动态，更新履历分别显示最新赛果日与最新近况日。

运行 `bash scripts/local_race_sync.sh` 可立即补跑一批。日志位于 `~/Library/Logs/duramente-race-sync.log`。执行 `launchctl print "gui/$(id -u)/com.duramente.race-sync"` 查看任务状态，执行 `bash scripts/install_local_sync_launchd.sh --uninstall` 卸载定时任务。GitHub Actions 的 Race data sync 提供手动增量、退役马月度复核与单马重试。马匹近况继续由云端采集。[日程和近况投稿入口](../README.md#数据来源与更新)

JBIS 指数只在维护者要求时人工核对。保存当次官方中央平地指数页后，运行 `python3 scripts/sync_sire_indices.py --page-file /path/to/page.html --report /tmp/sire-index-report.json` 即可离线校验，加 `--apply` 可写入。页面标注 JBIS 原始更新日。[JBIS 资料获取说明](https://www.jbis.or.jp/help/faq/)

**JBIS 逐匹定时抓取已停用**。它只更新逐匹 JBIS 奖金，网站继续使用既有快照作为来源对照和缺失时的备用值。JBIS ID、历史奖金、来源及旧队列状态均保留。

赛绩报告会列出暂缓更新的马匹 ID。仅当整批其余马匹都通过、单匹两套赛果一致且只多出一场已完赛的非胜场时，可保留该马上一版记录并继续核验整批。JRA 官方重赏胜场校验仍会执行。待来源数据一致后，在 Race data sync 的手动运行中填入 `horse_id`，先试跑，核实后再选 `apply`。只要仍有暂缓马匹，全库刷新日期就保持原值。增量模式下，已知赛果尚未写入逐马页时保留待核场次，个别连接中断也保留旧档案和重试记录。已经能读到当天赛果却发现赛事、场次或名次冲突时，整批停发。

### 中央转地方的练马师

在仓库外选一个缓存目录，运行 `python3 scripts/backfill_central_trainers.py --cache /tmp/duramente-trainers --fetch`。核对 `report.json` 和 `missing.json` 后，去掉 `--fetch`、加 `--apply` 即可离线更新两份履历。每个中央出赛阶段先读首末场，练马师编号不同或出现地方马赴中央参赛时逐场核对。比对赛事、日期、马号、名次、马名与 netkeiba 编号，按赛果里的 [東] 和 [西] 记录美浦和栗东。[地] 只证明地方所属，具体地区以同马的 NAR 成绩表为准。日期是直接观察到的出赛日。保留先前独立核实的转籍、马主和登记资料。

### 近况线索的评分与发布

在 `scripts/news_rating.py` 中，每个来源按每匹马分别打分。媒体候选在 `.github/sync/media_candidates.json`，X 候选在 `data/horse_news_pending.json`。两个文件都在 `ratings` 中按马匹 ID 保留分数及逐条加扣分，顶层取最高分排序。X 署名由官方 oEmbed 核对，离线或署名不符时先等待原文。

| 维度 | 规则 |
| --- | --- |
| 身份 0–50 | 全名或核实乘用名 +34，受控牧场简称 +32，本账号爱称线索 +24，正文命中 +23，名称证据取一项。赛马语境 +16，其他领域 −60，亲属或募集马 −55。 |
| 客观信息 0–50 | 可信来源 +19，事实 +23 或现场影像 +19，具体细节 +6。主观评论或臆测 −45，独立实测数据夹带猜测 −10，无关信息 −45，单纯前瞻 −35，近三天同一匹马同一事件的转载 −60。 |

分项先加减再分别限制在 0–50。用 `scripts/tests/news_calibration.json` 的 26 条真实样本回测，正例评分时排除自身已入库的记录，重复样本只带当时已有的记录。噪音最高 50 分，现场与出资人记录为 69–79 分，机构和媒体最低 94 分。相邻两组边界中点向上取整，得到 60 和 87。新回测须同时检查两组间是否还有间隔。

- 87–100 分进入 `auto_ready`，等待核定中文稿和原始出处。
- 60–86 分进入 `needs_review`。复核时补齐已确认的身份和语境，核实有具体事实或现场材料加 38 分。复核达到 87 分且通过身份、署名、日期、摘要检查后发布。未达标记为 `rejected`。编辑直接排除时须写明原因，客观分清零。
- 0–59 分记为 `auto_rejected`。`.github/sync/news_decisions.json` 按线索 ID 与马匹 ID 留下初评、复核分、结论及原因。已处理的组合再次出现时跳过，保留同一来源中的其他马匹。

用 `python3 scripts/track_news.py rescore` 重排现有候选。用 `review` 核定媒体原文、`corroborate` 补佐证或 `reject --candidate ID --horse-id 编号 --reason 理由` 排除。X 按 `scripts/ingest_x_news.py` 的原帖核验流程处理。一条只有链接的提交先入候选，等编辑补齐短讯。按能证明的发生日入档，未披露发生日时用原始刊发日。赛前计划、实际出赛与赛后采访分别核对。

**云端审发**随 `horse-news.yml` 在采集后执行，手动选择 `review_only` 可只处理现有队列。每轮优先核对最多 25 个未审的马匹与线索组合，包括全部 `auto_ready` 及 65 分以上（含）的 `needs_review`。只有审核步骤读取 `DEEPSEEK_API_KEY`。未配置、超时或服务不可用时保留候选和已完成的采集。使用 [DeepSeek 接口](https://api-docs.deepseek.com/api/create-chat-completion/) 的 `deepseek-chat`，强制返回 JSON，温度 0.2。

媒体需核对原文标题与刊发日。X 需重新核对 oEmbed 署名、正文指纹和唯一主体，爱称、引用、无字照片等留给编辑。仅把公开来源、目标马名、近期同马短讯和必要日期送审。首轮按 `PUBLISH / REJECT / HOLD` 分流，拟发稿件再独立复核事实。以原文片段核对马名、日期、数字和高风险事实，复评分数仍须达 87。按同一事件优先处理内容更详实的原文，两轮都指向本站同一匹马已有事件的媒体原文可补作佐证。未通过的稿件保留在候选的 `auto_review`，缺原文可隔日重查。用既有入库程序生成单马索引和更新履历，完整 Python 与 Node 测试通过后才推送。

**中文短讯**须点名。档案有 `hkjc_name_zh` 时采用香港赛马会正式译名的简体形式，否则保留日文原名。名称及简繁对照由 `scripts/news_names.py` 维护，新增港译时核对所用汉字。只写原文证实的事实。一口马主转述俱乐部已报告的休养、体重、坂路或跑马路训练可以收录，须有可核对的依据。删除个人情绪、复出猜测与未官宣的下战目标。个人账号的计划须另找正式公告。保留原帖署名和链接。

**本机发布**在干净、已与远端对齐的 main 上运行。先用 `bash scripts/auto_publish_news.sh > /tmp/duramente-ready.json` 导出高分候选模板。编辑在仓库外只保留核准条目，填写 `summary`、媒体原文的 `source_url` 和 `source_name`、已证实的 `event_date`（仅知刊发日就留空），逐条将 `approved` 改为 `true`。运行 `bash scripts/auto_publish_news.sh --approved /tmp/duramente-ready.json`。脚本在独立副本核对候选、正文指纹和日期，复查 X 原文，重建履历并运行 Python 与 Node 测试。任一条失败即停止整批，保留工作目录。通过后快进推送，远端已经前移时停止。

**检索别名**由 `scripts/catalogue.py` 根据英文名、繁简港译、带身份核对的乘用记录、指定原帖以及维护者提供的 [花名清单](../scripts/search_aliases.json) 重建。部分幼驹爱称仅用于找到母马资料，不改变母马姓名。搜索入口采用 NFKC 和大小写归一化。搜索词不参与新闻身份判定，未提供出处的外号不加入。

## 故障排查

- **列表/详情加载失败**：检查 Network 中 JSON 的路径与 HTTP 状态；使用页面重试。缓存失败会释放，下次可重新请求。
- **旧样式/模块 404**：确保 `src/`、`styles/` 已部署，刷新后检查版本资源；不要只上传根目录三文件。
- **分析加载失败**：检查 ECharts CDN、`data/analytics/`；页面提供重载。列表不依赖 ECharts。
- **照片不显示**：外部 netkeiba 图片可能拒绝访问；页面保留原站链接，不伪造照片。
- **数据更新后选项数量不匹配**：运行 `python3 scripts/build_summary.py`，并执行 `scripts/tests/test_summary.py`；不要覆盖保留的 `trainers` / `owners` 历史 facets。
- **真数据冲突**：保留双方改动，逐项人工核对；禁止用 ours/theirs 整体覆盖研究数据。
- **JBIS 队列状态异常**：不要根据旧 cursor 猜测已完成档案。保留原报告，按迁移规则重新排队；失败档案会保留错误信息和尝试次数，不会覆盖已验证奖金。

研究工作区回归：`npm run test:research` 验证实际地图平移、缩放、标记点击、同步列表、产驹追溯、A/B 图形点选、筛选下钻和同母导航。完整资料专项为 `npm run test:profile`。均支持 TEST_BASE_URL、TEST_OUTPUT_DIR、CHROME_PATH。赛果更新后执行 `python3 scripts/build_racecourse_population.py`，或通过现有同步重建流程生成索引。

文案、照片与历史功能回归：`npm run test:content`；界面用语见 [UX_COPY.md](UX_COPY.md)。

发布检查：现有浏览器套件均支持 `TEST_BROWSER=webkit`（需先安装 Playwright WebKit）。`npm run test:mobile` 使用 WebKit iPhone 13 触控模拟。所有批量截图保持在被忽略的 `test-results/` 或临时目录；不要提交第三方参考画面或照片截图。

本轮信息层级与资料回归：`npm run test:post-merge`。使用现有浏览器配置环境变量；`TEST_BROWSER=webkit` 可运行 Safari 对应引擎。截图输出到 `TEST_OUTPUT_DIR`，不要整批提交临时 QA 图片。
