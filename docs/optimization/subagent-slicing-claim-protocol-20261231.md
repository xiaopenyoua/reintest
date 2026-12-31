# 子 Agent 拆分：swarm 评估与认领制切分（2026-12-31）

范围：生成侧 orchestrator 派生的探索子 Agent。执行平面不在本记录内。

> **2026-12-31 第二轮修订**：本文初版关于 ownership 归属错位的判断有误，已在 §2.1 更正；子 Agent 写探测已放开，见 §2。

## 1. 触发问题：2026-12-30 实测死结

2026-12-30 的三轮 Invoicing 真实验收都没有产出用例。核对状态文件与事件时间线后定位到瓶颈（`acceptance-20261230/`）：

- 状态文件里的缺口轨迹：`10:36 gaps=40` → `10:42 gaps=35` → `10:47 gaps=27`，约 1.5 分钟/缺口，推算光探测需 35–45 分钟
- `create_test_cases` 被 `behavior_gaps_open` 确定性闸门拦截，起草阶段始终未到达
- 最新一轮 20.3 分钟 `completed`：16 实体（6 core）、22 条行为全部 verified、清理 verified、零红线，但 0 用例

**结论**：架构各机制均按设计工作（`subagent_parallel_hint` steer 送达、3 个原生子 Agent 派生成功并返回结构化 findings、写探测/清理闸门正常），问题是「必需行为矩阵规模 × 主线程单线程探测速度 > 17 分钟预算」。

### 纠正一条先前的错误判断

先前记录称「steer 未送达（rollout 里 grep 不到提示文本）」。该结论**不成立**：grep 用的是 `56110a95` 会话的 rollout，而该会话从未触发 hint。改用真正发出 hint 的 `a4407b80` 会话 rollout（thread `01a2c692-…`）后，提示文本 `已记录 6 个 core 实体` 出现 2 次。**steer 通道正常，无需修复。**

## 2. 子 Agent 当前能力边界（核实结果）

| 限制 | 位置 | 现状（2026-12-31 第二轮修订） |
|---|---|---|
| 子线程 browser 禁 `click`/`type`、禁 `role` 切换 | `browser-tool.ts:113`（`restrictReadOnly`，仅子线程为 true） | `click`/`type` **已放开**；`role` 切换仍禁（会替换整个会话的登录身份） |
| 子线程禁全部 `record_*` / `create_test_cases` / 笔记 / 记忆 / 环境 / 用例写入 | `mcp-server.ts:43` `NATIVE_SUBAGENT_DENY_TOOLS` | 保留不变 |
| 子线程跳过主线程预算与 tool gate | `mcp-server.ts:249` | 保留不变 |
| 子线程独立 browserKey `${browserKey}:${threadId}` | `browser-tool.ts:127` | 保留（只隔离 CDP 页面实例，不影响 ownership） |

### 2.1 更正：ownership 归属错位不成立

本节初版断言「`browser.ts` 的 `sessionOwnership` 按 `sessionId` 分桶，而 `BrowserSession` 按 `browserKey` 分桶 → 子 Agent 建的记录不会进入主线程 `ownedMarkers`」。**这个判断是错的**，把「浏览器实例按 thread 分桶」误读成了「ownership 按 thread 分桶」。实际代码：

- `browser.ts` 的 `openBrowser` 在构造 `BrowserSession` 时，把 `sessionOwnership.get(sessionId).ownedMarkers` 的**同一个 Set 引用**赋给 `session.ownedMarkers`（`browser.ts:687-688`）；
- 子 Agent 与主线程共用同一个 `sessionId`（`browserKey` 不同只是换了 CDP 页面），因此二者拿到的是同一个 Set；
- `rememberOwnedMarker` / `resolvePendingCreatedUrl` 写入的正是这个共享 Set，并按 `session.sessionId` 持久化到会话的 `browser-ownership.json`；
- `assertOwnedDestructiveAction` 的守卫按 `agentKey` 生效，子 Agent 复用 orchestrator 的工具定义，`agentKey` 仍是 orchestrator，所以破坏性操作的 owned-marker 守卫**对子 Agent 同样生效**。

结论：ownership 本来就是会话级共享的，不是放开写探测的阻塞项。

### 2.2 真实存在的并发缺陷（已修）

`persistOwnership` 原先所有写入都用同一个 `${file}.tmp` 再 `rename`。主线程与子 Agent 并发写时会互相截断同一个临时文件，可能产出损坏 JSON；读取侧 `parsePersistedOwnership` 抛错后回退成**空集合**，等于清理闸门突然看不见任何自建数据。已改为带 `pid` + 自增序号的唯一临时文件名（`browser.ts` 的 `ownershipTmpSeq`）。

### 2.3 仍然成立的两点

1. 放开前子 Agent 零写探测能力 → 缺口只能主线程串行消化（**已放开**）
2. 清理闸门只认 `record_cleanup`，子 Agent 无该工具——因此子 Agent 的清理结果必须由主线程复核后登记，这条保留

**遗留风险（未解）**：ownership 共享意味着子 Agent 也能删除**兄弟切片**刚建的记录（守卫只检查 marker 是否属于本会话，不检查归属线程）。当前依赖「切片互斥」来避免交叉删除；若认领轮出现重叠切片，该风险上升。按 marker 记录归属线程（`Map<marker, threadId>`）可以根治，但会牵动持久化格式与清理闸门，本轮未做。

## 3. swarm 可行性评估

从 `codex app-server generate-json-schema --enable multi_agent` 输出核实（codex-cli 0.164.0-alpha.11.1）：

```
CollabAgentTool enum:
  spawnAgent, sendInput, resumeAgent, wait, closeAgent,
  sendMessage, followupTask, interruptAgent, listAgents
SubAgentSource.thread_spawn: { depth, parent_thread_id, agent_nickname, agent_role }
MultiAgentMode: explicitRequestOnly | proactive | { custom }
```

协议层 swarm 原语齐备：子 Agent 可互发消息、可递归派生（`depth`）、委托策略可改。**但平台侧三个前提都不成立**：

- `codex-runtime.ts:511` 仅用 `subagentThreads` 在 dispose 时关浏览器，无子线程消息路由
- 无任何把消息投递给子线程的路径（`sendInput` 结果只回流主线程显示）
- 子 Agent 无写入能力，无法共享发现

### 关于「A 把功能 3 转交给 B」

协议支持发消息，但在当前状态模型下转交会立刻失效：

- **可转交对象不存在**：A 分析的「功能 3」在账本里落成的是 `B1…B22` 行为编号，不是「功能 3 这个活儿」。转交只能传自然语言（`AgentMessageInputContent` = `input_text`），B 收到后需重新理解并重做，成本 ≈ 重做
- **状态文件裸写**：`state.ts:90` 直接 `writeFile`，读-改-写无锁、无 tmp+rename → 两个子 Agent 并发写会互相丢记录
- **清理责任不随功能转移**：A 结束即 `closeAgent`，它建的 marker 在账本里但 B 不知道该继续清

人类团队能这样转交，靠的是「账本改 owner + 清理责任自动跟随」。子 Agent 缺这三件套（可序列化工作单元、可并发账本、所有权绑定清理），转交只会把混乱从一个 Agent 搬到两个。

**决策：暂不做 swarm。** 先做认领制——它用一次 fan-out/fan-in 拿到同样的「多视角投票」效果，且不需要消息通道、不引入并发写。真 swarm 留到认领制实测显示「仍然频繁切错且代价高」时再做，且先做最小版（只允许传一条冲突/依赖消息，不允许自由讨论）。

## 4. 采用方案：认领制切分（claim-based slicing）

核心判断：**拆分质量的重新分配要放在开工前（便宜），不是开工后（贵）。**

### 协议

1. **认领轮**：主 Agent 完成 `record_inventory` 后，派 2–4 个只读子 Agent，每个 brief 附**同一份**实体清单（名称/优先级/路由/Actions/capabilities），要求返回
   `{ claim: [实体名], rationale, dependsOn: [依赖的其它实体], unknowns, confidence }`
2. **合并**：主 Agent 收齐认领，调用 `record_slice_plan` 记录合并结果（确定性校验）
3. **探测轮**：按最终切片派探测子 Agent；写探测、清理验证与 `record_behaviors` 仍在主线程

### 拆分依据

- **不按模块/实体数均分**，按业务规则链聚类：Actions 里互相点名（如 Invoices 的 `Enter Payment` → Payments）或带 `cross_entity`/`picker`/`reversal`/`conversion` 能力的关联实体**并入同一切片**，否则跨实体行为必然漏测
- 残余跨片依赖写进 `dependsOn`，被依赖切片先探测
- 简单应用（1–2 模块）不派子 Agent、不做认领轮

## 5. 实现记录

| 变更 | 位置 |
|---|---|
| 新增 `TestDesignExplorationSlice` / `TestDesignExplorationPlan` 与 `state.explorationPlan` | `test-design/types.ts` |
| `TestDesignStatus.explorationPlan`（recorded/slices/coreEntities/uncovered/duplicated/unknownEntities/crossSliceDependencies） | `test-design/types.ts` |
| `sliceableCoreEntities()` + `evaluateExplorationPlan()`：core 实体必须恰好被一个切片认领、只允许清单内实体、报告跨片依赖 | `test-design/coverage.ts` |
| `nextActions` 在 core ≥3 时给出认领制提示或切片缺口修正提示 | `test-design/coverage.ts` |
| 新工具 `record_slice_plan`：校验不通过即 `isError` 返回未认领/重复认领清单；通过则落盘并返回跨片依赖与下一步 | `test-design/tools.ts` |
| 工具注册（catalog + 工厂 + 子线程 deny） | `packages/shared/src/agent-tools.ts`、`agents/tool-catalog.ts`、`agents/mcp-server.ts` |
| `record_inventory` 后的 steer 改为两轮认领协议；事件 `subagent_parallel_hint` → `subagent_claim_request`（payload 加 `protocol:"claim"`） | `worker.ts` |
| soul 增「认领制切分」条目；`DEFAULT_AGENTS_VERSION` 73 → 74 | `packages/shared/src/agent-defaults.ts` |
| skill 增「Claim-based slicing」小节（认领轮 JSON 格式、合并校验、关联实体同切片） | `skills/web-app-exploration/SKILL.md` |

### 设计取舍

- **不新增闸门**：`create_test_cases` 不因缺少切片计划被拦截——小应用不需要认领轮，硬拦会造成死锁。确定性价值放在「记录时校验」与「状态源提示」上
- **不做 Actions 标签耦合推断**：曾考虑用 Actions 文本匹配实体名推导耦合边，但单靠 capability 会让带 `cross_entity` 的实体与全部实体相连（噪声淹没信号）；子 Agent 自己申报的 `dependsOn` 是更准的信息源，故不引入推断
- **切片大小上限**：只作为 `slices` 的 schema `maxItems: 8` 约束，不作为业务硬校验，避免把「一个切片管全部」变成死锁点

## 6. 校验证据

`evaluateExplorationPlan` 六个用例（3 core + 1 secondary-with-skipReason，临时脚本验证后删除）：

| 用例 | 结果 |
|---|---|
| 未记录计划 | `recorded=false`，uncovered = 全部 3 个 core（secondary 因 skipReason 正确排除） |
| 合法切分（E1: Clients+Products / E2: Invoices, dependsOn Clients） | 通过，报告 `E2 → clients（在 E1）` |
| 漏认领（只认领 Clients） | uncovered = Products、Invoices |
| 重复认领（Clients 同时出现在 E1/E2） | duplicated = `Clients(E1/E2)` |
| 引用清单外实体（Payments） | unknown = Payments |
| 大小写/空格容错（`" clients "`） | 正确匹配 Clients |

`pnpm -r typecheck` 通过；`pnpm check:agents` → `4 default agents · 40 tools · 2 orchestrator`；`pnpm test` 通过。

## 7. 本方案未解决的问题

1. **17 分钟门槛未验证**：认领制改善「切得准不准」（漏模块/重复探测），不减少探测总量。放开子 Agent 写探测（§2）是提速的主要杠杆，但收益尚无实测数据
2. **子 Agent 互盲**：认领轮后子 Agent 之间仍无通道；起草阶段仍由主 Agent 串行合并
3. **`saveTestDesignState` 并发写**：仍裸 `writeFile`。子 Agent 目前被 deny-list 挡住不能写状态，所以未暴露；一旦放开状态写入必须加锁 + 唯一 tmp/rename（与 §2.2 同类问题）
4. **steer 静默失败**：`codex-runtime.ts:1286` 在 `activeTurn` 为空时丢弃、`.catch(() => undefined)` 吞错。当前实测可用，但认领引导依赖它，应补可观测性
5. **跨切片误删**：ownership 会话级共享，子 Agent 可删除兄弟切片刚建的记录；靠切片互斥规避，未按 marker 记录归属线程（§2.3 遗留风险）
6. **认领轮收敛**：实测中 3 个认领者全部认领同一条财务主链、前置实体无人认领。当前只在 steer/soul/skill 里加了「拆链或带排除重派」的指引，属提示词级约束，未做确定性校验，需下一轮实验验证是否有效

## 8. 下一步

1. 跑真实 Invoicing 验收，对比认领制前后的：子 Agent 派生数、`record_slice_plan` 是否被调用及校验结果、缺口消化速率、是否产出用例
2. 若认领制改善有限 → 做 §3 的最小 swarm（单子线程消息路由）
3. ~~修 ownership 归属 + 放开子 Agent 写探测~~ → ownership 归属经核实本已正确（§2.1），已直接放开子 Agent 写探测并修掉 `persistOwnership` 的 tmp 竞争（§2.2）。下一步是实测：子 Agent 写探测的缺口消化速率、清理残留率、以及认领轮收敛问题是否缓解