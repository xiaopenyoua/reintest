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

> **提示词更正（2026-12-31）**：r1（`invoicing-claim-r1`）、r2（`invoicing-writeprobe-r2`）以及 2026-12-30 的基线用的是长提示词——里面写了覆盖清单、清理要求和文档链接。这等于把评分标准提前告诉被测 Agent，属于作弊，这几轮结果**不能作为能力基线**。从 r3（`invoicing-stallfix-r3`）起，提示词统一为真实用户随口说的一句：
> `帮我测试 https://react.invoicing.co/demo 这个项目，站点可免登录访问`
> 数据集条目可固定自己的 `prompt` 字段，否则由 `generic_prompt()` 生成同样简短的一句话。规则已写入 AGENTS.md §5.1。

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
---

## r3 / r4：短提示词下的真实基线（2026-12-31 下午）

提示词改为真实用户一句话（见文首「提示词更正」）：`帮我测试 https://react.invoicing.co/demo 这个项目，站点可免登录访问`。此前 r1/r2/12-30 的轮次作废，不作基线。

| 指标 | r3（`invoicing-stallfix-r3`） | r4（`invoicing-parallel-probe-r4`） | 验收门槛 |
|---|---|---|---|
| 结束 | 25min 超时 | 25min 超时 | ≤17min |
| core / 实体 | 6 / 11 | 6 / 10 | — |
| verified 行为 | 34 | 57（+1 blocked +1 partial） | ≥66（1.2×55） |
| 缺口剩余 | 13 | **0**（probing 通过） | 0 |
| 清理 | pending（19 marker） | pending（26 marker） | verified / 如实 blocked |
| 用例 | 0 | 0 | ≥55 |
| 浏览器调用 | 318 | 424 | — |
| 最大静默 | 29.8s（stall 复现消失） | — | — |

### r3 的瓶颈：探测子 Agent 串行

03:25:26 spawn 第 1 个探测子 Agent → 03:32:14 才 close 并 spawn 第 2 个（等到 03:42:56）。两个切片本可并行，却串行占掉 17 分钟，主线程全程 `native_wait`。→ 已在 steer/soul/skill 中明确「每个切片**同时**派生探测子 Agent；主线程不空等，同时负责一个切片或记录行为」（v77）。

### r4 的瓶颈：切片负载不均 + 时间不够

并行探测生效（03:53:36–03:53:51 三连 spawn），缺口在 24.4 分钟清零，但时间已被耗尽，清理/理解/起草都没开始。行为分布：

| 切片 | 指派 | 实体 | 行为数 |
|---|---|---|---|
| S1-prereq | self（主线程） | Clients, Products | 16 |
| S2-billing | subagent | Invoices, Payments, Quotes | **23** |
| S3-expenses | subagent | Expenses | 7 |
| S4-secondary | subagent | Recurring Invoices, Tasks, Reports, Settings | 13 |

时间线：00:00 会话开始 → 03:30 `record_inventory` → 05:37 `record_slice_plan` → 06:30 三探测 spawn → **24:22 缺口清零** → 25:00 超时。

→ 下一步：切片均衡（每个切片 ≤2 个 core 实体，3–6 个切片同时探测），让关键路径从 23 条行为降到 ~12 条。
