# Reintest × TestSprite 产品级差距分析（PM 视角）

> 日期：2026-12-07
> 范围：TestSprite Web Portal 的 1:1 功能复刻。本文只比较“用户能否完成一条端到端测试生命周期”，不覆盖 CLI / MCP / API 测试 / 计费 / 企业集成。
> 依据：
> - 竞品文档现场重放与登录态实测：`docs/parity/competitor-docs.md`、`docs/TestSprite-竞品拆解.md`、`docs/parity/screenshots/ts-*.png`。
> - 我们的实现盘点与代码只读核对：`docs/parity/current-implementation.md`、`docs/parity/ui-spec.md`、`frontend/src/**`、`backend/**`、`packages/shared/src/index.ts`。
> - 方法：以竞品“六步闭环”为基线，拆成 8 段用户旅程；每段用“竞品行为 / 我们的现状 / 差距 / 用户影响 / 优先级”比较，再给出加权对齐分与下一步两个迭代。
> 说明：本文是产品分析，不修改任何代码。

---

## 0. 一页结论

> 2026-12-07 本切片后修订：New Project session-first、AskUserQuestion、create_project pending、confirm/reject/answer、Draft→Created、composer 锁定已从“缺失”推进到“代码完成、待真实 E2E”。下文保留切片前基线；标注“本切片后”的段落为最新事实。未关闭的 QA 问题见 §0.1。

Reintest 当前是**“高保真外壳 + 创建闭环代码完成但未验收”**，仍不是能完成测试生命周期的产品。

- 用户已经可以（代码 + 历史 live DB/事件 + Preview 证据）：登录、看到与竞品高度相似的 All Projects / New Project / Project 页面、从 New Project 进入 Agent 会话、收到结构化提问、回答、看到项目提案、确认后 Draft 变 Created；在项目里给 Agent 发消息并看到流式回复。
- 用户还不能：审阅测试计划、Apply / Run、看到任何一条真实测试结果、探索应用或形成项目记忆、把一次测试沉淀为回归。
- 最刺眼的问题已从“New Project 先建再说”转为“创建闭环尚未作为一条真实 UI 旅程验收”：迁移 0001 未应用、当前没有 proposed confirm 可现场渲染、无 outbox/幂等竞态、CORS 缺 `Idempotency-Key`。历史 DB 证明 answer + confirm 曾成功，不等于本轮 UI 全链路通过。
- 视觉上仍很像；按用户价值加权，切片后对齐分约 **31/100**（切片前基线 20/100，见第 3 节）。

一句话建议：**先完成“创建 → 提问 → 确认”的验收与加固，再集中做“计划 → 运行 → 证据”。**

## 0.1 本切片实际落地与未完成

**已落地（代码）**
- `POST /v1/sessions`：一个事务建 `status=draft` 项目投影 + `agent_sessions`；New Project 发送后进入会话并发首条消息。
- `AskUserQuestion` 与 `create_project` 工具只写 `pending_actions`（`question` / `confirm`），一次一卡有应用层 pre-check 与 23505 回退。
- `GET /v1/sessions/:id/pending-actions`、`GET /v1/pending-actions/:id`、`POST confirm|reject|answer`：成员校验、行锁、幂等键、CAS、`pending_result` 事件、提交后 `agent.resume`。
- confirm 事务内把 Draft 转 Created（或新建）并创建/复用 1 个环境；reject 终态不建项目；answer 存结构化 `answers/freeText` 并 resume。
- 前端 `PendingCard` + `usePendingAction`：确认卡 Review / Create Project / Not Now，问答卡多 Tab/Recommended/自由文本；卡片 dock 在 composer 上方；确认卡整行锁定，问答卡自由回答但 Send 禁用；刷新从 pending list 恢复；SSE `since` 续传。
- 侧栏状态改为 pending 感知的 Draft / Waiting for your answer / Not Run，去掉了把 Not Run 一律误标为 Changes ready to review 的映射。

**有证据但未验收**
- 历史 live DB：`pending_actions` 有 AskUserQuestion confirmed v1、create_project succeeded v2（effectRef=project）；`idempotency_keys` 有 answer/confirm 的 completed 记录；`session_events` 有 `pending_result` 与 resume。
- Preview：问答卡渲染、选项启用 Next、切 Tab、Answer 移除卡片并解锁 composer；Setup proposed 模式可编辑字段。
- 真实模式：Draft 行、空 pending、无 mock 数据已验证。

**未完成 / 未关闭**
- 运行库未应用迁移 0001，`pending_actions_one_proposed_uq` 不存在（QA P1）。
- 当前没有 proposed confirm 可现场渲染；Preview mock 只种问答卡；确认卡视觉与 Setup 联动仅代码核对。
- CORS 缺 `Idempotency-Key`；confirm 提交后 enqueue 无 outbox，存在重复 resume 竞态；confirm version 双增；answer 带 freeText 时校验过宽。
- 没有从 New Project 到 Created 的真实 UI 重放；`+` 附件、`/` 命令、模型选择仍是死控件。
- Draft 弃置无清理；无 GET environments，刷新后 Setup baseUrl 丢失。
- 计划、执行、结果、探索与记忆完全未做。

---

## 1. 核心用户旅程

| # | 旅程 | 用户目标 | “完成”的可观察标志 |
|---|---|---|---|
| J1 | 创建项目 | 用一句话、URL 或仓库启动一个测试项目 | 输入后进入会话，Agent 开始工作；可附仓库 / PRD / 测试账号 |
| J2 | 提问与回答 | 用最少轮次补全只有用户知道的信息 | 结构化问题卡；选项 / 推荐项 / 自由文本；答完继续 |
| J3 | 确认项目 | 在 Agent 真正落库前审阅并授权 | “Ready to create” 卡；Review / Create / Not Now；Draft → Created |
| J4 | 探索 | 看见 Agent 如何理解应用，并留下可复用记忆 | 探索状态 / 截图 / 页面 / 代码；项目 notes 跨会话复用 |
| J5 | 制定计划 | 审阅“将要测什么” | 计划按 use case 分组；提案计数；可展开步骤与 pass criterion |
| J6 | 应用与运行 | 把计划变成一次真实执行 | Apply Only / Apply and Run / Reject；环境选择；运行状态 |
| J7 | 审阅结果 | 判断通过 / 失败及其原因 | 实时计数；每步证据；Error / Cause / Fix；报告 |
| J8 | 迭代 | 修测试、补覆盖、重跑、复用记忆 | 新会话从 notes 起步；追加 / 编辑 / 重跑；趋势与回归 |

---

## 2. 逐旅程对比

### J1 创建项目（New Project）

**竞品行为**
New Project 问 “What should we test?”。用户粘贴 App 地址、仓库，或通过 `+` 添加 PRD / Issue / 测试账号；可切模型、用 `/` 命令。发送后创建的是 **Agent 会话**，不是正式项目：Agent 先做轻量侦察，再提问。此时 All Projects 里最多出现 Draft 投影。

**我们的现状（本切片后）**
`NewProjectPage` 的发送经 `App.tsx` 的 `NewProjectRoute` 先 `POST /v1/sessions`：服务端在一个事务里建 `status=draft` 的项目投影 + `agent_sessions`，再 `POST /v1/sessions/:id/messages`，并导航到 `/projects/:projectId/sessions/:sessionId`。Agent 可调用 `AskUserQuestion` 与 `create_project`。`+`、`/`、模型选择仍是无行为控件；三张起点卡只把文本回填到输入框。Draft 在确认前可见，confirm 时转 Created。

**差距**
入口语义已对齐“先问再建”，但仍缺附件、命令、模型选择；Draft 弃置没有清理；本轮没有从真实 UI 重放整条旅程；无法在创建时直接提供测试账号/PRD。

**用户影响**
用户第一次使用能看到 Agent 先提问，而不是直接落一条空项目；但仍无法在创建时提交测试账号/PRD/仓库，中途放弃会留下需清理的 Draft。

**优先级：P0**

---

### J2 提问与回答（Ask / Answer）

**竞品行为**
`AskUserQuestion` 是一个 typed tool：一次只问一组结构化问题，渲染成多 Tab 向导；选项带 Recommended 与说明，也支持自由文本；答案以结构化 `answers` 回传，直接用于 `create_project` 参数。有卡片在等时 composer 锁定；拒绝后 Agent 追问“要改什么”，而不是重来。

**我们的现状（本切片后）**
`AskUserQuestion` 已是 session-bound typed tool（`backend/agent/src/tools.ts`），`policy.ts` 的 allowlist 已加入；execute 只写 `pending_actions(kind=question)`。API 提供 `GET /v1/sessions/:id/pending-actions` 与 `POST /v1/pending-actions/:id/answer`，带成员校验、行锁、CAS、幂等键；答案存 `result.answers/freeText`，并通过 `[[reintest:pending_result]]` 恢复 Agent。前端 `PendingCard` 渲染多 Tab、Recommended、说明、自由文本；有问答卡时 composer 文本区可自由回答，但 Send 禁用（与竞品现场一致）。历史 live DB 有一条 question confirmed v1；本轮无活跃 proposed question，Preview 已交互验证。

**差距**
核心通道已具备。剩余：带 freeText 时 answers 校验过宽；Next 是“当前题已答”还是“全部题已答”未拍板；回答后与 Setup 草案没有可视联动；`create_project` 参数仍只有 name/baseUrl。

**用户影响**
用户可以用结构化选项或自由文本一次补齐关键信息，答案会回到 Agent；但答案的严格校验、问答卡到项目草案的联动仍不足，错误答案可能被接受。

**优先级：P0**

---

### J3 确认项目（Confirm Project）

**竞品行为**
`create_project` 产生 pending action，聊天上方出现 “Ready to create {name}” 卡：Review / Create Project / Not Now。确认时可带 overrides（改名字 / 环境等）；确认后由确定性服务在事务内创建项目与环境，Draft 变 Created，Setup 面板同步更新。重复确认幂等，一次只有一张卡在等。

**我们的现状（本切片后）**
`create_project` 只写 `pending_actions(kind=confirm)` 并返回 pending id（`backend/agent/src/tools.ts`）；`POST /v1/pending-actions/:id/confirm|reject` 在事务内建/转项目与 1 环境、写 `pending_result` 事件并 enqueue resume；reject 终态不建项目。前端确认卡有 Review / Create Project / Not Now，卡片 dock 在 composer 上方；确认卡整行锁定 composer；刷新从 pending list 恢复。历史 live DB 有 create_project succeeded v2（effectRef=project）。

**差距**
副作用闸门已存在，历史链路成功，但“已验收”不成立：迁移 0001 未应用、没有 outbox/事务性 enqueue、version 双增、CORS 缺 `Idempotency-Key`；当前无 proposed confirm 可现场渲染，卡片与 Setup 联动仅代码核对；`create_project` 参数不含 type/environment/sources。

**用户影响**
用户现在可以在 Agent 落库前确认或拒绝，信任模型开始成立；但在并发/跨域/刷新场景下仍可能重复创建或恢复失败，且在真实 UI 中尚未被证明。

**优先级：P0**

---

### J4 探索（Exploration）与项目记忆

**竞品行为**
Exploration tab 用云浏览器实时走查：live / 最近截图 / Pages Opened / Code / Notes。Agent 会读仓库代码、PR、Issue，并持续写入项目级 `brain/notes.md`，按主题分节（App parts、已知失败原因、What counts as correct）。新会话从这份 notes 起步，团队共享，不重复学习。

**我们的现状**
Exploration tab 是一句空态文案（`ProjectPage.tsx`）。没有任何浏览器探索或截图。`worker.ts` 只把最近一次 `repo_snapshots.summary` 截断到 4000 字符塞进 system prompt；Agent 没有 `gitea_tree / read_file / search_code` 工具，也没有 brain_notes 表或读写逻辑。Setup 面板的 Code 行只展示快照摘要，Properties / Environments 大多是硬编码。

**差距**
Agent 对被测应用的知识几乎为零；探索过程不可见；项目记忆不存在。

**用户影响**
用户看不到“Agent 学会了什么”，很难相信它写的用例；计划会泛化甚至臆造；每个会话都从冷启动开始，越用不会越懂应用。

**优先级：P0**（最小切片先做“代码工具 + notes + 可见探索状态”，云浏览器直播可后置）

---

### J5 制定计划（Plan）

**竞品行为**
计划是核心可审资产：`strategy.categories[]`（use case 覆盖模型）+ `cases[]`（title、priority、description 作为 pass criterion、action / assertion 步骤、caseKey / hash）。Agent 的改动先形成 proposal，不直接改 live plan；Plan tab 按 use case 分组，聊天出现 “N changes to the Test Plan”，支持三层 diff、勾选 / Left out、Form / YAML 编辑、Apply。

**我们的现状**
`plans / plan_versions / test_cases / test_case_steps` 四张表存在但没有任何读写代码；`packages/shared` 没有 plan 类型；没有 plan 路由；真实项目页传 `plan={[]}`（`App.tsx`），Plan tab 是空的；只有 Preview 用 `mockPlan` 渲染静态 UI，Apply / Reject 按钮没有 handler。

**差距**
没有“计划”这个可审、可 diff、可应用的核心对象。没有提案与 live plan 的分离，没有 diff / 勾选 / apply，也没有 pass criterion 的结构化承载。

**用户影响**
用户在用例生成前看不到“将要测什么”，更无法修改或只应用一部分；产品价值停在聊天，无法回答“凭什么是这条用例、它验证什么”。

**优先级：P0**

---

### J6 应用与运行（Apply / Run）

**竞品行为**
提案卡提供 Review Changes / Apply Only / Apply and Run N Tests / Reject。运行前还有 “Ready to run N tests” 卡，可选择 environment。确认后由执行面排队、并发执行，运行状态实时回传，统计 pass / fail / blocked。

**我们的现状**
没有 apply 路由，没有 execution 路由，没有 execution 队列。`backend/runner/src/main.ts` 仍是两行 `console.log`，只有一个脱离产品的独立 smoke fixture（TodoMVC 2/2 通过，见 `runner-slice.md`）。Plan 面板的 Apply 按钮是 inert 的，没有环境选择，也没有任何运行入口。

**差距**
计划与执行之间没有桥；没有 execution 生命周期（排队 / 运行 / 关闭 / 取消），没有 case 级任务分发，没有结果落库。

**用户影响**
用户点 Apply 没有任何反应，永远得不到一次真实测试结果；产品无法交付“帮你跑测试”的核心价值。

**优先级：P0**

---

### J7 审阅结果（Review Results）

**竞品行为**
Run 页实时显示 pass / fail / blocked 计数（2–3 秒刷新），提供 List / Map 视图；每条用例可看 step 列表、该步截图与 HTML snapshot、全量视频；失败详情有 Error / Cause / Fix 三 tab；运行结束自动生成报告与 fix prompt。

**我们的现状**
没有 Runs 页、结果 API、artifacts 读写或失败分析。All Projects 的 Latest Results 在真实数据下永远是 “Not Run”（`frontend/src/data/mock.ts` 的 `toProjectRow`）；Recent Projects 又把所有 “Not Run” 映射成 “Changes ready to review”（`App.tsx`），属于错误状态文案。

**差距**
完全没有结果面与证据链：没有 case 状态、没有步骤证据、没有失败归因、没有报告。

**用户影响**
即使执行真的发生，用户也无法判断是否通过、失败在哪一步、应该修产品还是修测试；没有回访理由，也无法把结果交给开发。

**优先级：P0**

---

### J8 迭代（Iterate）

**竞品行为**
多会话但共享项目记忆；支持 `/plan`、`/run`、`/failures`；可追加覆盖（append-tests）、编辑步骤并重跑、Auto-Heal；再叠加 Schedule / GitHub 触发与 Insights 趋势，把一次测试变成持续质量资产。

**我们的现状（本切片后）**
`App.tsx` 在项目路由会 `GET /v1/projects/:projectId/sessions` 并写入侧栏，不再把所有模式下的 `sessions` 固定为 `[]`；侧栏能显示真实会话与 pending 状态。但仍没有项目记忆、没有计划或结果可迭代，没有重跑、追加、排期或自动触发。

**差距**
会话已成为可浏览对象，但没有学习与回归循环。

**用户影响**
用户能看到同一项目下的多个会话，但每个会话仍从零开始，无法把一次测试沉淀为持续回归；留存与长期价值逻辑不成立。

**优先级：P1**（依赖 J4–J7）

---

## 3. 对齐评分：切片后约 31 / 100（切片前基线 20）

### 3.1 加权拆解（切片后）

| 维度 | 权重 | 竞品基线 | 我们的得分（0–100） | 加权得分 | 判断依据 |
|---|---:|---:|---:|---:|---|
| 工作台与视觉壳（登录、侧栏、All Projects、New Project、项目页布局） | 15% | 100 | 80 | 12.0 | 4 个实拍页面高度还原；但搜索 / 筛选 / 排序 / 分页多为静态 |
| 项目 / 环境 / 来源数据 | 10% | 100 | 35 | 3.5 | 项目 CRUD 与 Gitea 快照可用；confirm 会写 1 环境，但无 environments 读接口，Setup 仍有死控件 |
| 对话式创建（会话、提问、确认卡） | 20% | 100 | 65 | 13.0 | session-first、AskUserQuestion、pending、confirm/reject/answer、Draft→Created 代码完成；历史 DB 与 Preview 有证据；未真实 UI E2E，迁移/幂等/CORS 未关闭，不算验收 |
| 探索与项目记忆 | 10% | 100 | 5 | 0.5 | 仅注入 4000 字符仓库摘要；无浏览器、无代码工具、无 notes |
| 计划提案 / 审阅 / diff | 15% | 100 | 5 | 0.75 | 有表无代码；真实 Plan tab 为空，仅 Preview 有 mock；pending 框架未接 plan |
| 执行编排与取证 | 15% | 100 | 5 | 0.75 | runner 只有独立 smoke；无执行队列 / API / 结果落库 |
| 结果 / 洞察 / 迭代 | 10% | 100 | 0 | 0 | 无 Runs、无证据、无 Insights、无重跑 |
| 平台（安全 / 自动化 / 集成） | 5% | 100 | 10 | 0.5 | 有 JWT / workspace 基础；无 secret 加密、无 Schedule / GitHub / Slack |
| **合计** | **100%** |  |  | **31.0** |  |

### 3.2 为什么从 20 只升到 31

- **如果只比“看起来像不像”**：4 个页面的布局、字号、侧栏、卡片形态大约有 70–80 分，视觉复刻仍是最强的部分。
- **如果比“能不能用”**：创建闭环已从“假对话创建”推进到“代码完成 + 历史 DB 往返成功”，但未作为一条真实 UI 旅程验收；计划、运行、结果、记忆仍不存在。
- **评分口径**：这是“产品可交付度”，不是“工程完成度”。对话式创建给 65 而不是更高，是因为完成度真实存在但验收与加固未闭合；剩余五个维度几乎没动。
- **31 分的含义**：仍只可内部演示；可以证明“Agent 先问、我确认后才创建”的机制存在，但不能向真实用户承诺并发/刷新/跨域下不重复、不丢失。

---

## 4. Top 5 用户可见差距（切片后重排）

1. **计划资产缺失**
   没有 Plan IR、proposal、diff、apply。真实项目的 Plan tab 为空；用户看不到“将要测什么”，也无法只应用一部分变更。没有计划就没有后续执行与结果的语义基础。

2. **执行与结果证据链缺失**
   runner 未接执行编排；没有 Runs 页、case 状态、步骤截图、失败归因。用户点 Apply 无反应，产品无法交付“测试结果”这一最终价值。

3. **探索与项目记忆缺失**
   没有浏览器走查、没有代码读取工具、没有 brain notes。Agent 对应用几乎无知，计划只能泛化；会话每次冷启动，越用不会越懂应用。

4. **创建闭环未验收、未加固（已不再是“缺失”）**
   代码与历史 DB 证明 Ask → Confirm → Created 能走通，但本轮没有真实 UI 重放；迁移 0001 未应用导致一次一卡仅为应用层保证；CORS/幂等/outbox/version/answer 校验未关闭；确认卡无 proposed 状态可现场复现。用户可见风险是“看起来能用，但在并发、刷新、跨域时可能重复或失败”。

5. **Draft 阴影与工作台真实数据化**
   放弃的 New Project 会话留下永久 Draft；无 GET environments 导致刷新后 Setup 丢失 baseUrl；All Projects 搜索/筛选/分页仍多为静态，项目左栏多数 tab 不可点。它们不是主价值，但会持续制造“像但不好用”的观感。

---

## 5. 下一步两个迭代（PM 建议）

### 迭代 1：可信的创建闭环 “Ask → Confirm → Created”

**状态（本切片后）**
代码已落地，未验收。已完成：New Project session-first、AskUserQuestion/问答卡、create_project pending/确认卡、confirm/reject/answer、Draft→Created、composer 锁定、pending 刷新恢复、状态文案修正。未关闭：迁移 0001、CORS、resume 竞态/outbox、version 语义、answer 校验、真实 UI E2E、确认卡现场复现、Draft 清理、GET environments。

**目标**
用户从 New Project 输入 URL，到 Agent 提出 1–3 个结构化问题、给出项目提案、用户确认后生成一个 Created 项目；全程可刷新恢复，重复操作不产生重复数据。

**范围**
- New Project 发送改为创建 Agent 会话（可先建 Draft 项目投影，但不得是 Created）。
- 实现 `AskUserQuestion` 工具与 `kind=question` 的 pending action；前端问答卡支持选项、Recommended、自由文本、Submit。
- `create_project` 工具写入 `pending_actions`；前端 “Ready to create {name}” 卡支持 Review / Create Project / Not Now。
- 新增 confirm / reject / answer API，带 CAS、`(sessionId, toolCallId)` 唯一约束与幂等；确认后在事务内创建项目 + 环境，`draft → created`；拒绝后 Agent 继续对话。
- 有 pending 时 composer 锁定；SSE 推送 pending 卡事件；刷新 / 换设备可恢复同一张卡。
- Setup 面板读取真实项目 / 环境 / 来源；All Projects 与 Recent Projects 的状态由真实数据驱动。
- 修正项目列表状态：Draft 只在确认前出现；确认后为 Not Run；不再把 Not Run 误标为 “Changes ready to review”。

**不做**
计划、执行、探索直播、secret 卡片、workspace 邀请、计费。

**成功标准（可验收）**
1. 端到端：10/10 次从 New Project 输入 URL 到 Created，无需人工介入；中位时长 ≤ 3 分钟。
2. 正确性：确认前不存在 `status=created` 的项目；确认后恰好 1 个项目、1 个环境；重复 confirm、双击、刷新均不产生重复项目。
3. 恢复：在提问卡或确认卡时刷新 / 换设备，恢复同一张卡，且不重复执行 Agent 回合。
4. 交互：有 pending 时 composer 禁用；回答 / 拒绝后恢复；拒绝后 Agent 继续对话并询问要改什么。
5. 列表：Draft 只在未确认时出现；确认后变 Not Run；Recent Projects 状态文案正确。
6. 可用性：5 名内部用户无需说明即可完成，任务完成率 ≥ 90%，0 个 P0 卡死。

**验收状态（本切片后）**
- 1 端到端：未验证（没有从真实 UI 重放）。
- 2 正确性：部分（代码 + 历史 DB 证明 1 项目/1 环境；并发/双击/刷新未重测；迁移 0001 缺失）。
- 3 恢复：部分（Preview + 代码；真实 proposed confirm 不可复现）。
- 4 交互：部分（问答卡锁与 composer 矩阵 Preview 通过；确认卡锁定仅代码核对）。
- 5 列表：部分（Draft/Waiting/Not Run 已真实驱动；无 plan proposal 状态）。
- 6 可用性：未做。

> 结论：这 6 条没有一条能按“整包通过”勾选；迭代 1 仍是当前最高优先级。

---

### 迭代 2：结果闭环 “Plan → Apply → Run → Evidence”

**目标**
已创建的项目能生成一份可审计划；用户 Apply and Run 后看到一次真实执行的结果，并能定位到失败步骤与原因。

**范围**
- 定义共享 Plan IR：`strategy.categories[]` + `cases[]`（title、description 作为 pass criterion、priority、category、steps[action | assertion]、caseKey、hash）。
- Agent 生成计划提案（`plan_proposals / plan_proposal_changes` 或 `plan_versions` 的 proposed 状态）；聊天出现 “N changes to the Test Plan”，Plan tab 分组展示。
- diff 实现计数级与用例级（步骤词级可后置）；支持勾选 / Left out；Apply Only / Apply and Run / Reject；apply 生成新 `plan_version`，带 base hash CAS 与 “Nothing to save”。
- 执行编排：`execution.run` 队列，每 case 一个 job；runner 从 plan 生成 Midscene YAML（action → `aiAct`，assertion → `aiAssert`，首步 / 环境 → `gotoUrl`），写 `execution_case_results / result_steps / artifacts`；`expectedCount` 到齐后关闭 execution。
- Run 页：pass / fail / blocked 计数、case 列表、step 列表、截图 / HTML、失败步高亮；基础失败分类（product / test / environment）；报告链接。
- 运行中 2–3 秒轮询或 SSE；刷新可恢复。

**不做**
Python 代码生成、Map / 视频、Auto-Heal、Insights 趋势、Schedule / GitHub / Slack、API 测试、Form / YAML 编辑器（可先只读）。

**成功标准（可验收）**
1. 黄金路径：在 TodoMVC 或 example.com 上生成 ≥ 6 条用例、≥ 2 个 use case；Apply and Run 后 execution 自动关闭，stats 与预期一致。
2. 证据完整：100% 预期 result 行到达终态；每个 failed case 至少 1 个 failed step + 截图；每个 passed case 有 step log，否则标 `unverified`，不允许无证据 Pass。
3. 幂等与并发：重复 Apply / 重复 Run / 双击不产生重复 execution；版本冲突返回 409 并可重拉。
4. 用户价值：5 名内部用户能从 Run 页说出“哪条失败、失败在哪一步、可能是产品还是测试 / 环境问题”，评分 ≥ 4/5。
5. 性能：本地 6 条用例从 Apply 到首个结果 < 60 秒；全量完成 < 5 分钟（不含模型排队）。
6. 回归：迭代 1 的创建 / 提问 / 确认流程全部通过，SSE 不断流。

---

## 6. 关键产品决策（需拍板）

1. **Draft 的语义**
   推荐“确认前存在 Draft 项目投影（列表可见、带 Draft 徽标），确认时才转 Created”。这同时满足竞品实测的“Draft 已在 All Projects 可见”和文档的“Nothing is created until confirm”；需要明确 Draft 不可运行、不可生成结果。

2. **计划的唯一真相源**
   Alpha 以 plan version 为准；Midscene YAML 是带 plan hash 的派生产物；每条结果必须绑定 `planVersion + hash + environment`，禁止用上次运行的 trace 冒充计划。

3. **探索的最小定义**
   迭代 1 / 2 先做“代码读取工具 + brain notes + 可观测探索状态”；云浏览器实时直播放到后续。否则计划质量无法达到可审标准。

4. **Pass 的证据强度**
   Pass 的必要条件建议为：“runner exit 0 + 所有硬断言通过 + 存在 step log”。`aiAssert` 只作为断言与分类，不允许把硬失败判 Pass；无 step log 标记 `unverified`。这既是产品信任问题，也是与竞品差异化的机会。

5. **幂等与并发**
   pending action 已用 CAS + `(sessionId, toolCallId)` 唯一 + 幂等键；重复 confirm 返回同一结果。仍缺：部分唯一索引迁移未应用、事务性 resume claim/outbox、version 语义统一。前端“一次一张卡”只是 UI 约束，不是并发控制。

6. **验收方式**
   用脚本化 E2E 走完整旅程（Playwright / Midscene），不以“截图相似度”或“页面存在”作为对齐完成。每个迭代必须带可重复的成功标准。

7. **问答卡 Next 语义**
   当前实现为“当前题已答即可 Next，最后一题才要求全部已答”；任务文本曾要求“全部答完前 Next 禁用”。需产品拍板并补 UI 测试，避免预览与验收标准不一致。

---

## 7. 证据索引

**竞品**
- `docs/parity/competitor-docs.md`：§1 六步闭环 / 页面地图；§2 对话式创建与卡片；§3 计划提案 / diff；§4 执行与取证；§5 Sources；§6 环境与 secret；§7 Insights。
- `docs/TestSprite-竞品拆解.md`：§5 对话式创建项目；§6 计划生成；§7 UI 执行 / 取证 / Auto-Heal；§9 运行编排 / 分析 / 报告；§11.2 复刻必须补的 12 个机制。
- `docs/测试平台功能对齐矩阵.md`：A1–G2 总表与 P0 差距清单。
- `docs/parity/ui-spec.md`：4 个实拍页面的布局与状态映射。

**我们的实现（本切片后核对）**
- `frontend/src/App.tsx`：New Project 发送改为 `POST /v1/sessions` → `POST /messages` → 跳会话；项目路由加载真实 sessions；侧栏状态 pending 感知；真实项目 `plan=[]`。
- `frontend/src/pages/ProjectPage.tsx`：真实 transcript + pending dock；Setup proposed 模式可编辑 Name/Type/Env；确认卡/问答卡由 `usePendingAction` 驱动；Plan / Exploration 仍为空或静态。
- `frontend/src/components/PendingCard.tsx`、`usePendingAction.ts`、`Composer.tsx`：确认卡 Review/Create/Not Now，问答卡 Tab/选项/自由文本；刷新恢复；确认卡整行锁定、问答卡 Send 禁用；409 重拉。
- `frontend/src/pending.ts`、`app-data.tsx`、`useSessionEvents.ts`：pending 解析/overrides、侧栏 pending 注册、`since` 续传。
- `frontend/src/data/mock.ts`：`toProjectRow` 对 created 无结果显示 Not Run；Preview 只种 `mockQuestionPending`，没有 confirm mock。
- `backend/agent/src/tools.ts`：`AskUserQuestion` + `create_project` 只写 `pending_actions`；`pending.ts` 做一次一卡 pre-check/23505 回退。
- `backend/agent/src/policy.ts`：allowlist 为 `echo / create_project / AskUserQuestion`。
- `backend/agent/src/worker.ts`：区分 `pending_result` job，不写 user_message；settle 时发 `run_finished{requires_action}` + `pending_created`。
- `backend/api/src/routes/sessions.ts`：`POST /v1/sessions` 事务建 Draft + session；消息/SSE/since 可用。
- `backend/api/src/routes/pending.ts`：list/detail/confirm/reject/answer，成员校验、行锁、幂等、CAS、pending_result、提交后 resume；仍有 §0.1 的未关闭项。
- `backend/api/src/main.ts`：已注册 projects / gitea / sessions / pending；CORS `allowedHeaders` 缺 `Idempotency-Key`。
- `backend/db/src/schema.ts`：声明 `pending_actions_one_proposed_uq`；迁移 0001 存在但未应用到运行库，`meta/0001_snapshot.json` 缺失。
- `backend/runner/src/main.ts`：仍是占位；`backend/runner/src/smoke.ts` 仅独立 smoke。
- `packages/shared/src/index.ts`：有 Project / Session / Pending 摘要与 `PENDING_RESULT_MARKER`，没有 Plan IR。

**当前实现盘点**
- `docs/parity/current-implementation.md`：模块状态总表与 §5 的 P0 缺口。
- `docs/parity/runner-slice.md`：Midscene runner 已能跑 golden fixture（2/2），但未接执行表 / 队列。

---

## 8. 结论

Reintest 的问题已经不只是“页面不像”，而是“创建闭环差验收，后续旅程仍断”。

- 视觉壳已经足以让用户产生“这就是 TestSprite”的期待。
- 本切片补齐了“Agent 先问、用户确认后才创建”的代码机制，并留下了历史 live DB 的 answer + confirm 证据；但还没有一条真实 UI 旅程能证明它在刷新、双击、并发、跨域下可靠。
- 因此，下一步的胜负手不是增加第五个页面，而是按顺序做三件事：
  1. **验收与加固 Ask → Confirm → Created**：应用迁移 0001、修 CORS/outbox/version/校验，完成真实 E2E；让用户第一次稳定感到“Agent 在替我工作，但最终决定权在我”。
  2. **Plan → Apply → Run → Evidence**：让用户第一次拿到可审计划与可定位结果。
  3. **探索与记忆**：让计划有依据、会话越用越懂应用。

在这三条打通之前，任何 Insights、Auto-Heal、Schedule、GitHub、CLI / MCP 的投入都只是放大一个还不能用的产品。
