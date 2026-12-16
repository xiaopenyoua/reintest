# Healer 轮次预算方案对比实验

> 2026-12-15 · 数据来源：项目 828 的历史 `heal_runs`（22 行，6 个用例）+ 场景模拟

## 问题现象

会话 `6a6f8363…` 中 `request_heal` 返回「已尝试修复 5 轮，达到上限 2」，导致 Healer 无法启动；
实际这些用例从未进入过 Healer，历史记录全部是 `generation_error`（Generator 重生成）与
重复点击产生的 `escalated`。

## 候选方案

| 方案 | 预算作用域 | 统计规则 |
| --- | --- | --- |
| P0 旧逻辑 | project + caseKey（终身） | 统计所有非 `skipped` 行数（含 Generator / escalated） |
| P1 失败结果级 | caseResultId（终身） | 只统计 `script_issue` 的最大 `round` |
| P2 会话级 | sessionId + caseKey | 同上 |
| P3 请求级（采用） | budgetKey（一次点击批次 / 一条聊天消息的 run_started seq）+ caseResultId | 只统计 `script_issue` 的最大 `round` |
| P4 无限制 | 无 | 永远允许 |

## 历史数据统计（项目 828，22 条 heal_runs）

| 用例 | 行数 | 分类/状态分布 | P0 新请求 | P1/P2/P3 |
| --- | --- | --- | --- | --- |
| maint-cleanup-images-dry-run | 6 | generation_error: skipped×2, completed×2, escalated×2 | BLOCK (att=4) | ALLOW (att=0) |
| maint-recycle-bin-review-and-destroy-guard | 3 | generation_error: completed×2, escalated×1 | BLOCK (att=3) | ALLOW (att=0) |
| page-delete-two-step | 3 | generation_error: failed×1, escalated×2 | BLOCK (att=3) | ALLOW (att=0) |
| page-revisions-view | 3 | generation_error: failed×1, escalated×2 | BLOCK (att=3) | ALLOW (att=0) |
| settings-audit-log-view | 3 | generation_error: failed×1, escalated×2 | BLOCK (att=3) | ALLOW (att=0) |
| user-create-and-delete | 4 | generation_error: failed×1, escalated×3 | BLOCK (att=4) | ALLOW (att=0) |

结论：旧逻辑下 6/6 个用例全部被历史 Generator/escalated 记录锁死；新方案下 6/6 可正常进入 Healer。

## 场景对比（同一失败结果 R1，HEAL_MAX_ROUNDS=2）

| 场景 | P0 全局 | P1 结果级 | P2 会话级 | P3 请求级 | P4 无限 |
| --- | --- | --- | --- | --- | --- |
| E1 同请求第 1 次 | ALLOW(0) | ALLOW(0) | ALLOW(0) | ALLOW(0) | ALLOW |
| E2 同请求第 2 次 | ALLOW(1) | ALLOW(1) | ALLOW(1) | ALLOW(1) | ALLOW |
| E3 同请求第 3 次（应拦） | BLOCK(2) | BLOCK(2) | BLOCK(2) | **BLOCK(2)** | ALLOW |
| E4 同会话新消息 | BLOCK(3) | BLOCK(2) | BLOCK(2) | **ALLOW(0)** | ALLOW |
| E5 新会话 | BLOCK(4) | BLOCK(2) | ALLOW(0) | **ALLOW(0)** | ALLOW |
| E6 新点击/新 turn | BLOCK(5) | BLOCK(2) | BLOCK(2) | **ALLOW(0)** | ALLOW |
| E7 新失败结果 R2 | BLOCK(6) | ALLOW(0) | ALLOW(0) | **ALLOW(0)** | ALLOW |
| 允许次数 | 2/7 | 3/7 | 4/7 | **6/7** | 7/7 |

P3 是唯一同时满足「单次请求内防无限循环」与「新会话/新消息/新点击可重试」的方案。

## 落地实现

- 新增迁移 `0027_heal_budget_key.sql`：`heal_runs.budget_key` + `(budget_key, case_result_id)` 索引。
- 运行页点击：接口为每个点击批次生成一个 `budgetKey`，同批所有 `heal_runs` 共享；
- 聊天入口：`request_heal` 以当前会话最新 `run_started` 事件的 seq 生成 `chat:<session>:<seq>`，同一轮消息内共享，新用户消息自然换 key；
- `prepareHeal` 只统计 `caseResultId + budget_key` 且 `classification='script_issue'` 的行，取最大 `round` 与 `HEAL_MAX_ROUNDS` 比较；Generator 重生成不消耗预算；
- 达到上限时只更新本请求对应行的 `escalated` 与 reason（「本次请求中该用例已尝试修复 N 轮…」），不再影响后续请求。

## 实测

- 直接调用 `prepareHeal`：同一 `budgetKey` 下返回 `ready:1 → ready:2 → budget:2`；
- 换一个新 `budgetKey` 立即返回 `ready:1`；
- 历史 22 条旧记录（`budget_key IS NULL`）不再参与任何新请求的预算统计。
