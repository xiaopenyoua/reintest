# 验收记录：认领制切分（2026-12-31）

目的：验证「认领制切分」是否改善探索拆分质量。方案与取舍见
`docs/optimization/subagent-slicing-claim-protocol-20261231.md`。

## 环境

| 项 | 值 |
|---|---|
| 数据集 | Invoicing（`react.invoicing.co/demo`，免登录、单默认角色） |
| 命令 | `python3 scripts/acceptance/run_generation_acceptance.py --projects invoicing-react-demo --timeout-min 25 --out docs/optimization/acceptance-20261231/invoicing-claim-r1.json` |
| Agent 版本 | `DEFAULT_AGENTS_VERSION=74`（认领制 soul 条目） |
| 工具数 | 40（新增 `record_slice_plan`） |
| 会话 | `d64840de-dc9c-463d-817e-2a29c5859f3e` |
| 冷启动 | 全新 workspace/project/environment/session；concurrency=1；未改模型/技能/工具白名单之外的任何参数 |

## 对照基线（2026-12-30，`acceptance-20261230/`）

同数据集、同通用提示词、同一架构（认领制之前）：

| 轮次 | 时长 | 实体 | verified 行为 | 用例 | 结果 |
|---|---|---|---|---|---|
| r1 | 20min 超时 | 16（6 core） | 22 | 0 | 缺口 40→27，约 1.5 分钟/缺口 |
| r3 | 20.3min `completed` | 16（6 core） | 22 | 0 | 清理 verified、零红线，仍未到起草 |

## 本轮观察项

1. `subagent_claim_request` 事件是否发出
2. 认领轮子 Agent 派生数（期望 2–4）
3. `record_slice_plan` 是否被调用；校验通过还是被拒（未认领/重复认领/清单外实体）
4. 缺口消化速率 vs 基线的 1.5 分钟/缺口
5. 是否产出用例提案

## 结果（2026-12-31 实测完成）

**结论：认领制 + 只读子 Agent 是负收益，本轮验收失败（0 用例、清理未闭环、超时中止）。**

| 指标 | 本轮（认领制，子 Agent 只读） | 基线 2026-12-30 r3 |
|---|---|---|
| 时长 / 结束方式 | 25 分钟，`stopReason=aborted`（超时） | 20.3 分钟，`completed` |
| 实体 | 11（6 core） | 16（6 core） |
| verified 行为 | **9** | 22 |
| 清理 | **pending** | verified |
| 用例 | 0 | 0 |
| `subagent_claim_request` | 1（已发出） | — |
| 子 Agent 派生 | 4（3 认领 + 1 探测） | 0 |
| `record_slice_plan` | 1 次，校验通过（`ok:true`） | — |

### 观察项逐条

1. `subagent_claim_request` 事件：**已发出**（1 次）。
2. 认领轮子 Agent 派生数：3，符合预期的 2–4。
3. `record_slice_plan`：被调用且**校验通过**——3 个切片互斥覆盖 6 个 core 实体，跨片依赖 `financial→parties`、`tasks→parties` 均声明。确定性校验按设计工作。
4. 缺口消化速率：**劣于基线**。25 分钟只记录 9 条 verified 行为，基线 20.3 分钟为 22 条。
5. 用例提案：0。

### 归因（按 AGENTS.md §5.2.1 区分）

**主因是用例设计/探测能力不足，不是探索信息不足。**

1. **认领轮的固定开销吃掉了探测时间**：前约 10 分钟花在 3 个子 Agent 认领 + 合并上，期间主线程没有推进清单与探测，实体数从基线的 16 掉到 11。
2. **只读子 Agent 不产生写行为证据**：认领轮之后派出的探测子 Agent 仍是只读，而 `record_behaviors` 的 `verified` 必须有主线程自己的浏览器证据 → 所有写探测（创建/计算/状态流转）仍由主线程串行完成。并行只省下了「看页面」的时间，没省下「做业务」的时间——而缺口矩阵里值钱的是后者。
3. **认领轮收敛失败**：3 个认领者全部认领了同一条财务主链（Invoice/Quote/Payment），Client/Product/Task 无人认领，最终由主线程自己补上。实际并行度只有 1/3。合并结果合法，但认领轮没有产生差异化分工。

### 本轮暴露并已修复的真实缺陷

`persistOwnership` 原先所有写入共用同一个 `browser-ownership.json.tmp` 再 `rename`，主线程与子 Agent 并发写会互相截断同一个临时文件，可能产出损坏 JSON；读取侧解析失败会回退成**空集合**，等于清理闸门突然看不见任何自建数据。已改为带 `pid` + 自增序号的唯一临时文件名。

### 更正

本轮方案文档初版断言的「ownership 归属错位（子 Agent 建的记录进不了主线程 `ownedMarkers`）」**不成立**：`openBrowser` 把 `sessionOwnership.get(sessionId)` 里的同一个 Set 引用赋给每个 `BrowserSession`，子 Agent 与主线程共用 `sessionId`，因此 ownership 本就会话级共享，破坏性守卫（按 `agentKey=orchestrator` 生效）对子 Agent 同样有效。详见 `docs/optimization/subagent-slicing-claim-protocol-20261231.md` §2.1。

### 下一步

用「子 Agent 可写探测」的配置（`DEFAULT_AGENTS_VERSION=75`）在同数据集重跑，对比：缺口消化速率、清理残留率、认领轮是否仍收敛。