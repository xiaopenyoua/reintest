# 首页看板重构：从「实时运维监控台」到「测试质量工作台」

日期：2026-12-29

## 1. 背景与问题

旧首页（`frontend/src/pages/HomePage.tsx`，标题「项目运行 全景看板 / REALTIME OPERATIONS BOARD」）按平台内部视角组织：项目总数 / 活跃项目 / 进行中会话 / 运行中测试 / 24h 通过率 / 等待确认 6 个 KPI，3D 项目果园作为主视觉，随后是「此刻正在发生」、项目卡片、用例运行、会话列表、实时动态。

问题：

1. **信息优先级错位**：QA / 开发 / 测试负责人打开首页首先想知道「测试是否健康、坏了什么、我该做什么」，而旧首页首先回答的是「系统里有多少东西、哪些正在动」。
2. **首屏加载是整页空白 + 通用 spinner**（「正在读取实时运行数据…」）：无骨架屏、无缓存首帧，刷新时整页闪 loading，布局跳变，观感像卡死或草稿。
3. **视觉语言偏演示**：渐变大标题、六色发光 KPI、3D 场景占据主视觉，弱化了质量结论。

目标：重做首页信息架构（指标与数据接口保留，新增质量聚合），保留「项目果园」但降级为次要区块（仍可交互），并重做加载体验。

## 2. 竞品调研

调研方式说明：本次通过 WebFetch 能打开的官方文档有限（Cypress Cloud、LambdaTest Insights 页面成功；ReportPortal / Katalon / BrowserStack / mabl 的若干文档链接返回 404 / 403，WebSearch 无结果），其余产品结论来自对既有产品形态的了解，已单独标注。

### 2.1 有直接来源的观察

| 产品 | 首页/看板展示什么 | 来源 |
|---|---|---|
| Cypress Cloud · Analytics | 项目级分析：test case statistics、common errors、test run duration、flake rates、各项目趋势；企业级可跨项目看模式与异常；Data Extract API 导出聚合/原始测试数据 | https://docs.cypress.io/app/cloud/features/analytics |
| LambdaTest · Insights | 可定制 Dashboards；Overview（平台上正在跑的测试）；Error Insights（错误与 command log 分析）；Flaky Tests AI（抖动测试监控）；Test Case Insights（按 describe 块的用例质量）；API / 设备 / 用量等专题视图 | https://www.lambdatest.com/support/docs/analytics-overview/ |

### 2.2 同类产品既有形态（无 live 来源，产品知识）

- **ReportPortal / Allure**：Launch 统计（通过 / 失败 / 跳过）、趋势图、失败分类（defect/product/environment）、Most Failed、Flaky 表、按时间/负责人/标签切片。
- **Katalon TestOps**：测试结果与质量洞察看板、失败列表、覆盖与执行进度、测试计划健康度。
- **BrowserStack TestOps / Test Management**：执行概览、通过率、失败分布、趋势、按项目/套件/环境切片。
- **mabl**：测试健康度、失败与通过趋势、覆盖率（journey 覆盖）、flaky 检测、最近运行与失败原因。
- **TestRail**：Milestone / 覆盖率 / 活动报告，最近运行与执行统计。
- **TestSprite**：以 AI 生成用例与运行结果为中心，突出最近测试结果、失败用例与其步骤/证据。
- **Playwright HTML report / GitHub Actions checks**：单次运行的 pass/fail/skip 汇总与失败证据入口。

### 2.3 归纳：自动化测试平台的 dashboard 用户想看到什么

1. **健康结论**：整体通过率（带趋势与对比上期）、最近统计窗口内的失败数量。
2. **要处理的问题（actionable）**：失败用例列表、失败原因归类（产品缺陷 / 脚本问题 / 环境问题 / 用例脆弱…）、新失败与 flaky 的区分，能一键跳到失败证据。
3. **时间趋势**：按天通过率，数据不足时也不伪造。
4. **稳定性**：flaky / 不稳定用例。
5. **正在进行的活动**：运行中的测试与实时进度、等待确认的操作。
6. **范围下钻**：项目级别的用例数、最近运行结果与活跃状态，点击查看项目/运行详情。
7. **加载体验**：首屏立刻有结构（骨架或缓存数据），刷新不打断阅读。

## 3. 新版首页信息架构

保留果园（`ProjectConstellation`），移到右侧次要列「项目果园」面板；其余区块重排为质量结果优先。

| 区块 | 回答的问题 | 数据来源 |
|---|---|---|
| 顶栏（标题、工作区、同步 pill、刷新） | 数据是否最新 | 轮询状态 / 上次成功时间 |
| KPI 行：近 7 日通过率（加宽主卡：环比 + sparkline）、失败用例、疑似不稳定、运行中测试、等待确认、用例总数 | 测试是否健康、量级多大 | `quality.current` / `quality.previous` / `quality.trend` / `summary` |
| 运行趋势（图表 / 表格切换）：左「每日通过率」折线，右「每日结果数量」通过/失败/跳过堆叠柱 | 趋势是否在恶化、跑了多少 | `quality.trend`（按浏览器时区按天聚合） |
| 需要关注：失败原因分布横向排行条 + 最近失败用例列表 | 坏了什么、原因构成、该看哪里 | `quality.failures`、`quality.failureClasses` |
| 最近运行（进度条、失败分类；面板内滚动列表） | 最近每次运行情况 | `executions` |
| 进行中（运行中的测试 + 进行中/待确认会话） | 现在有什么在跑、要不要我确认 | `executions(active)`、`sessions(active/pendingAction)` |
| 项目果园（保留） | 项目整体活跃度 | `projects` |
| 疑似不稳定用例：每条用例的通过 / 失败占比条（细分段条） | 哪些用例在抖动 | `quality.flaky` |
| 项目（紧凑行：用例数、最近运行通过/失败、进度条；面板内滚动列表） | 哪个项目需要处理 | `projects` |

布局细节：KPI 行 7 列网格，通过率主卡跨 2 列（<=1380px 时跨 3 列并换 3 列布局，<=760px 跨 2 列）；主区两列 1.6fr / 1fr，左右列内容高度基本对齐（主列：趋势 + 需要关注 + 最近运行；侧列：进行中 + 果园 + 不稳定 + 项目）。抽屉（项目详情、运行详情与用例明细）保持不变。移除旧版「此刻正在发生」、独立会话列表、「实时动态」时间线、渐变标题/eyebrow。

图表规范：全部为手写 inline SVG（无新增依赖）；单轴、图例 + 数值直标、悬停提示、表格兜底；配色经 dataviz palette 校验 —— 通过率折线 `#257de0` / `#338ced`（light / dark），通过 / 失败 / 跳过使用状态色 `#0aac23` / `#dc3c3d` / 中性灰。

同时修复了果园组件的一个潜在崩溃：`scene.js` 的 `placeProject` 在普通函数作用域里引用了 `this.folded`，当看板轮询刷新导致项目卡片内容变化（`update()` → `placeProject({ immediate: true })`）时会抛 `TypeError` 并使整页白屏；现在由调用方显式传入 `folded` 状态。

## 4. 加载体验

- **首屏骨架**：无数据时直接渲染页面真实结构（KPI 卡、面板、列表占位 shimmer），不再出现整页 spinner 与空面板。
- **Stale-while-revalidate**：每个工作区最近一次成功响应写入 `localStorage`（key `reintest.home.dashboard.v3:<workspaceId>`，最长 24 小时）；再次打开先显示缓存并标注「正在同步…」，后台请求完成后无闪烁替换。
- **后台轮询**：保留 2 秒轮询与页面可见性/项目更新触发；失败时保留上次数据，仅顶栏 pill 提示「同步中断 · 显示上次数据」。
- **果园加载**：`ProjectConstellation` 自带「正在铺开星光果园」占位动画保持不变，仅在果园面板内部出现。

## 5. 数据接口变更

`GET /v1/dashboard/overview` 新增 `quality` 字段与可选 `tz` 查询参数（浏览器 IANA 时区，非法值回退 UTC）：

- `quality.trend[]`：近 7 天按天 `{date, passed, failed, skipped, passRate}`（SQL `generate_series` 补齐无数据日期）。
- `quality.previous`：前 7 天合计与通过率（用于环比）。
- `quality.current`：窗口内通过 / 失败 / 跳过、通过率、运行次数、失败用例数 / 失败次数、不稳定用例数。
- `quality.failures[]`：近 7 天按 `(projectId, caseKey)` 去重、按最近失败时间倒序的最近 8 条失败（含 `failureClass` / 错误摘要 / 重试次数 / 是否 flaky，标题取当前生效计划版本）。
- `quality.failureClasses[]`：近 7 天失败分类计数。
- `quality.flaky[]`：近 7 天同一用例既有通过又有失败的用例（最多 8 条，附总数）。

前端类型同步更新于 `frontend/src/dashboard-types.ts`。

## 6. 验证

- `pnpm --filter @reintest/api typecheck`、`pnpm --filter @reintest/web typecheck`、`pnpm -r typecheck` 通过。
- 通过 `browser-skill` 打开 `http://172.30.2.108:36013/` 真实首页：KPI（62% / 31 / 26 / …）、通过率折线 + 每日结果堆叠柱、失败原因排行条、失败列表、进行中实时运行、果园、不稳定用例占比条与项目列表均正常渲染；无 console 异常；点击失败行打开运行抽屉并加载用例明细正常。
- 图表配色经 dataviz palette validator 校验（系列色 light `#257de0` / dark `#338ced`；通过 / 失败 / 跳过状态色 `#0aac23` / `#dc3c3d` / 中性灰，均带图例与数值标注）。
