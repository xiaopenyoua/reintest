# 项目页卡顿分析（实测）

环境：本地 API `http://127.0.0.1:36023`、bookstack 项目、远程 Postgres。
方法：同一 token 连续请求，记录 `time_total` 与响应大小；冷/热各测一次。

## 1. 接口耗时

| 接口 | 冷启动首次 | 预热后 | 大小 |
|---|---:|---:|---:|
| `GET /v1/projects/:id` | 5.67 s | 0.08 s | 266 B |
| `GET /v1/projects/:id/executions?limit=200` | 3.54 s | 0.26 s | 54 KB |
| `GET /v1/projects/:id/test-cases` | 11.8 s | 0.38 s | 91 KB |
| `GET /v1/projects/:id/plan` | 20.5 s | 0.85 s | 93 KB |
| `GET /v1/projects/:id/sessions` | 0.31 s | 0.31 s | 908 B |
| `GET /v1/workspaces/:id/activity` | — | 0.42 s | 3.4 KB |

结论：**首屏卡顿主要来自接口冷启动**。项目页一进来并发请求项目详情、
`test-cases`、`executions`、`plan`；冷启动时这几个接口合计可能 >30 s。
热起来后 `plan` 仍需 ~0.85 s，`test-cases` ~0.38 s。

## 2. 前端持续卡顿的原因（代码）

1. **重复轮询运行详情**
   `frontend/src/pages/ProjectPage.tsx:639` 有一个无条件 `setInterval(..., 1000)`
   请求 `/v1/executions/:id` 并 `setDetail`；同一文件上方已有 SSE + 1s fallback
   (`:563-650`)。SSE 健康时仍然每秒多拉一次完整 execution detail。
2. **运行列表固定轮询**
   `ProjectPage.tsx:302` 每 3 s 拉一次 `/executions`，不区分页面是否可见/是否有运行。
3. **活动面板一次性拉大包**
   `ProjectPage.tsx:1626` 同时请求 `executions?limit=200` + sessions + audit，
   payload 可达几十 KB，并在前端合并排序。
4. **每秒整页重渲染**
   `ProjectPage.tsx:634`、`:6833` 在运行中每秒 `setNow`，带动大子树重渲染；
   计划有 35 条用例、运行记录 42 条。
5. **Agent 调度图每次渲染重算**
   `frontend/src/components/AgentDispatchPanel.tsx:370` 直接调用
   `graphFor(parsed, now)`，未 memo；运行中每秒 `now` 变化都会重建节点/边数组，
   ReactFlow 收到全新对象再渲染。工具调用 60+ 时更明显。
6. **工具轨迹全量渲染**
   会话事件和工具卡片没有虚拟化；一次 discovery 可有 60–76 次工具调用。

## 3. 建议的对照实验（待执行）

| 实验 | 改动 | 预期指标 |
|---|---|---|
| L1 | 删除 `ProjectPage.tsx:639` 的重复 1s 轮询 | 运行页网络请求下降 ~50%，CPU 下降 |
| L2 | `graphFor` 用 `useMemo([parsed, hasRunning])`，仅在运行时 tick | 调度面板每秒重算消失 |
| L3 | 运行/活动列表改为分页或虚拟列表，去掉 `limit=200` | 首屏 DOM/JS 下降 |
| L4 | 首屏并行请求改为按 tab 懒加载；避免同时拉 plan+test-cases+executions | 冷启动首屏时间下降 |
| L5 | API 侧为 plan/test-cases 做批量查询，消除 N+1 | 冷/热接口耗时下降 |

验收指标：Chrome Performance 面板的 `long task` 数量、React commit 时间、
首屏 `DOMContentLoaded → 可交互`、以及上述接口的 p95。
