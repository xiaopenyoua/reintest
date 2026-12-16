# Run experience: acceptance and technical plan

> 来源：2026-12-11 竞品录屏逐帧分析 + 本仓库审计 + 20+ 个开源项目调研。

## 1. 最终验收（两部分同等重要）

### A. 与录屏表现一致

- 测试用例列表点击 `Run All N` 先出现环境弹层：`Environment: default` + Run 按钮。
- Run 页面：面包屑、标题、`N tests on host · env`、进度条、计时器、右侧 Tests 面板。
- 画布：点阵背景、左侧缩放控件、右侧浮层；**无人工操作时自动运镜**。
- 新页面节点出现 → 相机平滑聚焦（约 3.4x）→ 2.8s 后 fit-all 总览；连续新节点相机插值重定向。
- 节点：URL、真实截图、加载态、`N tests · M touches`、红色 `N failed here`。
- 边：贝塞尔曲线；普通蓝灰、活动高亮、失败红色；同 URL 合并节点。
- 活动标签：测试名 + 秒数，多个堆叠，测试离开后消失。
- 底部动作条：`Reading /url`、`Click '...'`、`Fill '...'`、`Waiting for the page...`。
- 右侧 Tests：分组、缩略图、状态、`N pages · 最后动作`、hover 追踪路径、点击打开结果。
- 结束：总结卡、通过率、通过/失败/阻塞/总数、失败摘要、Re-Run / Agent Look / Report、List/Map 切换、最终完整地图。

### B. 功能可交付

- 首次反馈秒级出现；用例并发生成/执行；语义未变复用脚本。
- 环境、URL、变量、账号、storage state 贯穿 chat → discovery → planner → generator → runner。
- 每条结果有截图、视频、URL、动作、失败分类。
- 失败区分 product / environment / test fragility / script error。
- 重跑稳定；报告回答“哪里坏了、为什么、证据、下一步”。

## 2. 选型

采用：

- 画布：`@xyflow/react` 13（已存在），`maxZoom=4`。
- 布局：`@dagrejs/dagre` 3，`rankdir=LR`，固定节点尺寸，增量节点保持顺序。
- 相机：React Flow `setCenter` / `fitView`，自研 Camera Director，单一调度器。
- 实时：`GET /executions/:id/live` SSE invalidation，客户端回退 1.5s 轮询。
- 执行：Playwright Python + 现有 runner；执行级 storage state 复用。
- 报告：runner 生成 HTML report artifact；`executions.stats` 聚合。
- 生成/修复：Grounded 直连生成 + skill + semantic hash + live smoke 自动修复；不引入 Midscene。

不采用：X6/G6/Cytoscape/Sigma/Svelte Flow（DOM 节点或 React 集成成本），Temporal/BullMQ（重复基础设施），browserless（SSPL），Allure/ReportPortal 部署（Java 运维）。

调研覆盖：xyflow、Svelte Flow、Cytoscape.js、Sigma.js、G6、X6、vis-network、Reaflow、dagre、elkjs、d3-dag、react-zoom-pan-pinch、react-spring/motion、Playwright、Trace Viewer、pg-boss、better-sse、OpenTelemetry、BullMQ、Temporal、Stagehand、Midscene、Playwright MCP、Shortest 等 20+ 项目。

## 3. 数据与事件

- `execution_touches` 增加 `step_index` / `action_type` / `status` 以支撑活动标签与失败贴页。
- 事件流：`page_visit`、`transition`、`action`、`screenshot`、`case_status`、`failure`、`run_finished`。
- SSE 以 DB 为 source of truth，`snapshot` 失效通知驱动前端增量刷新。

## 4. Camera Director

```
IDLE → FOCUS(node, zoom 3.4, 2.8s) → OVERVIEW(fitView, 1s) → IDLE
```

- 新节点插入触发 FOCUS；连续新节点取消当前并重定向。
- 只有 viewport 动画，节点坐标保持稳定。
- 完成后最后一次 FOCUS，再落回 OVERVIEW。
- 用户手动操作可临时进入 MANUAL（后续）。

## 5. 已落地（本次）

- dagre LR 地图、节点失败计数、活动标签、底部动作条。
- 自动相机 focus/overview（`data-camera-state` 可断言）。
- SSE `/executions/:id/live` + 前端 SSE 失效刷新/回退。
- 环境弹层（Environment select + Run）在每次运行入口出现。
- 执行级登录态复用（同一 execution 只 SSO 一次）。
- 截图等待首次绘制（避免空白页面卡片）、JPEG Content-Type 修复。
- 运行完成生成 `report.html` artifact 与 `executions.stats`。
- 失败分类扩展到 `product_defect` / `test_fragility` / `environment_issue` / `script_error`。
- 手动/选中/重跑改为按调度链派发；缺少环境时不再静默使用第一个环境。
- 全页运行路由 `/projects/:id/runs/:runId` 启用，包含 Run 标题、进度、总结卡、地图、Tests 与产物。
- 脚本步骤在 capture 时实时落库，活动标签/地图/侧栏不必等用例结束。
- 运行详情固定 1s 轮询 + SSE 加速；SSE 断开自动回退。
