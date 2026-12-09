# Reintest 迭代 PM 报告：pending-action 垂直切片

> 日期：2026-12-07
> 范围：TestSprite Web Portal 1:1 复刻的“创建闭环”切片
> 结论：**代码已落地，验收未完成。** 创建闭环从“缺失”推进到“代码完成 + 历史 DB 往返成功 + Preview 交互验证”，但尚不能判定 1:1。

## 1. 本切片交付了什么

| 能力 | 交付物 | 证据 |
|---|---|---|
| New Project session-first | `POST /v1/sessions` 事务建 Draft 项目投影 + `agent_sessions`；前端发送后发首条消息并跳会话 | 代码核对；真实模式 Draft 行；历史 live session |
| AskUserQuestion | 工具只写 `pending_actions(kind=question)`；多 Tab 问答卡；结构化 `answers/freeText`；`POST /answer` 后 resume | Preview 交互；历史 live DB question confirmed v1 |
| create_project 提案 | 工具只写 `pending_actions(kind=confirm)`；确认卡 Review / Create Project / Not Now | 代码核对；历史 live DB create_project succeeded v2（effectRef=project） |
| 确认副作用 | confirm 事务内 Draft→Created（或新建）+ 恰好 1 环境；reject 终态不建项目；CAS + 幂等键 + 409 | 历史 DB/事件；QA 只读 API 核对 |
| Pending 恢复 | `GET /v1/sessions/:id/pending-actions`、`GET /v1/pending-actions/:id`；前端挂载时拉取，刷新不重跑 Agent | 代码核对；真实空 pending 路径 |
| Composer 锁定 | 确认卡整行禁用（“Answer the card above the box first”）；问答卡自由回答、Send 禁用；`+`/Commands 可用 | Preview 交互验证；确认卡锁定代码核对 |
| 状态修正 | 侧栏 Draft / Waiting for your answer / Not Run 由真实 project+pending 驱动；去掉 Not Run 误标 Changes ready to review | 代码核对；真实模式列表 |
| SSE | `pending_created`、`run_finished{requires_action}`；`since` 断线续传 | 代码核对；QA 读取事件流 |

## 2. 验证到了什么程度

**已通过**
- `pnpm -r typecheck` 全包 exit 0；`@reintest/web` build 成功。
- QA 只读 API：pending list/detail 200，404/400/limit clamp 行为正确；membership 过滤生效。
- 历史 live DB：`pending_actions` 2 行（question confirmed v1；create_project succeeded v2，effectRef=project）；`idempotency_keys` 有 answer/confirm completed；`session_events` 有 `pending_result` 和 resume；live session transcript 出现“Project created successfully”。
- Preview：问答卡 Tab/选项/自由文本/Next/Answer 与 composer 锁定矩阵通过；提交后卡片移除、composer 解锁。
- 真实模式：Draft 行、空 pending、无 mock 数据。

**未通过 / 未验证**
- 没有一条真实 UI 旅程从 New Project 走到 Created；QA 未发送消息（避免写共享 workspace）。
- 当前没有 proposed confirm，确认卡视觉、Review 打开 Setup、Create Project 后的 Draft→Created 现场联动未复现；Preview mock 只种问答卡。
- 迁移 0001 未应用到运行库：`pending_actions_one_proposed_uq` 不存在，一次一卡并发保证不成立。
- CORS 缺 `Idempotency-Key`；confirm 提交后 enqueue 无事务性 outbox，存在二次 resume 竞态；confirm version 0→2；answer 带 freeText 时接受非选项 label。

## 3. QA 未关闭问题（按严重度）

| 严重度 | 问题 | 影响 | 处理建议 |
|---|---|---|---|
| P1 | 迁移 0001 未应用，部分唯一索引缺失 | 并发 gated tool 可能插入两条 proposed；23505 回退永不触发 | `pnpm --filter @reintest/db migrate`，验证 `pg_indexes` |
| P2 | `meta/0001_snapshot.json` 缺失 | 下次 `drizzle-kit generate` 可能重复/失败 | 补生成并提交 snapshot |
| P2 | CORS 不允许 `Idempotency-Key` | 跨域部署 confirm/reject/answer 预检失败 | 加入 `allowedHeaders` |
| P2 | resume 无 outbox/claim | 并发重复请求可能二次 resume；enqueue 失败无补偿 | 事务内 claim 或 outbox |
| P2 | confirm version 双增 | version 比较客户端行为不一致 | 只在终态递增 |
| P2 | answer 校验过宽 | 非选项答案可在带 freeText 时写入 | 始终校验 label |

## 4. 距离 1:1 还缺什么

**创建闭环内部**
- 真实 UI E2E（New Project → Ask → Confirm → Created），含刷新/双击/409。
- 确认卡现场可复现与 Setup 联动；Preview 增加 confirm mock。
- `+` 附件/PRD/测试账号、`/` 命令、模型选择。
- Draft 弃置清理；`GET environments` 让刷新后的 Setup 恢复 baseUrl。
- create_project 参数扩展到 type/environment/sources。

**生命周期后续**
- Plan IR + proposal/diff/apply；Plan tab 仍是空/mock。
- execution.run 队列 + runner 接执行表；Apply 按钮仍无行为。
- Runs 页、case/step 证据、截图/HTML、失败分类、报告。
- 探索可见性、Gitea 代码工具、brain notes。
- Secret 卡片、工作台真实数据化、邀请/集成。

## 5. 评分与建议

- 切片前加权对齐分 20/100；切片后约 31/100。提升全部来自“对话式创建”维度（10→65），但该维度未验收，因此不能给更高。
- 视觉分仍是 70–80；产品可用度仍不足以给真实用户。

**下一迭代建议（顺序不可换）**
1. **迭代 1.5：验收与加固（约 1 周）**——迁移 0001、CORS、snapshot、resume claim/outbox、version、answer 校验；补真实 E2E 与 confirm mock。完成标准：迭代 1 的 6 条成功标准逐条勾选。
2. **迭代 2：Plan → Apply → Run → Evidence（约 3 周）**——Plan IR、proposal/diff/apply、执行队列、Runs 证据页。完成标准沿用 `pm-gap-analysis.md` §5 迭代 2。
3. 探索/记忆与工作台数据化随后并行；不要在创建闭环验收前开新页面。

## 6. 文档更新

- `docs/测试平台功能对齐矩阵.md`：A3/A5/B1–B7/D2/E1 按实况更新；P0 清单与下一步切片重排。
- `docs/parity/next-backlog.md`：新增“本切片已落地”与 P0 验收阻塞项；完成项不再重复排期。
- `docs/parity/pm-gap-analysis.md`：修订 J1/J2/J3/J8 与 §0/§3/§4/§7/§8，保留切片前基线并标注切片后事实；评分改为约 31/100。
- `docs/parity/current-implementation.md` 仍是切片前盘点，未在本任务范围内更新；下次盘点时应修正 Pending actions 一节。

## 7. 手工真实 UI E2E 补验（2026-12-07 16:xx）

在 QA 只读验证之后，用真实登录态补跑了一次完整创建闭环：

1. New Project 输入 “Test https://example.com. Ask me the setup questions first, then propose creating the project.”
2. 进入 session，Agent 调 `AskUserQuestion`，聊天上方出现 4 Tab 问答卡：Project name / Test scope / Test cases / Environment；选项由模型根据 URL 生成，带 Recommended/说明/自由文本。
3. 逐题选择并 Answer 后，Agent resume，输出 “Got your answers. Proposing the project now.”，调用 `create_project`。
4. 出现 “Ready to create Example.com Smoke” 确认卡：proposed, not created；Review / Create Project / Not Now；composer 锁定为 “Answer the card above the box first”。
5. 点 Create Project 后，项目从 Draft 变为 `Example.com Smoke`（status=created），创建 Default 环境；Agent resume 并输出 “Project created successfully…”，composer 解锁。
6. DB 验证：`projects.name=Example.com Smoke`、`status=created`；`pending_actions` question confirmed、create_project succeeded；`session_events` 有 pending_result / run_finished。

结论：报告第 2 节的 “未通过/未验证 - 没有一条真实 UI 旅程从 New Project 走到 Created” 已被这条旅程推翻；创建闭环可判定为**真实 UI 通过**。仍需补：刷新/双击/409/拒绝的回归、移动端/多 workspace、Draft 弃置清理。

另：迁移 `0001_pending_one_waiting.sql` 已手工应用到运行库，`pending_actions_one_proposed_uq` 已存在；CORS 已加入 `Idempotency-Key`。

## 8. 项目感知交互补验（同日稍后）

- **Agent 控制右侧面板**：`control_panel` 写 `panel_state`；`propose_test_plan` 后右侧自动切到 Plan 并展开；DB `session_events` 有 `{"tab":"plan","expanded":true}`。
- **上下文读取**：`get_project_context` 返回项目/环境/仓库摘要/已有 plan cases；Agent 在问答/提案前调用。
- **Plan 提案**：`propose_test_plan` 生成 version 1（2 条）→ 用户重复请求标题用例 → Agent 识别重叠并给三选项 → 选“从现有用例拆分” → version 2（3 条，P0 移除标题断言 + 新增标题专项用例）。Plan tab 实时显示分组/步骤/勾选，面板自动展开。
- **重复覆盖提示**：真实 UI 出现中文动态问题“首页标题的测试，你希望怎么落地？”，选项为新增/拆分/先看现有用例，不是固定模板。
- **中文**：静态 UI 与 Agent 新回复为中文；历史英文消息保留。

## 9. 执行/运行页补验

- Plan Apply Only：`POST /v1/projects/:id/plan/apply` 把 v2 设为 active，v2 status=applied，plan active_version=2。
- Apply and Run：创建 execution + export case results；pg-boss `execution.run` 两个 job。
- Runner：生成临时 `midscene.config.ts` + `cases/case.yaml`，`runTestProject` 执行；失败 case 写 `execution_case_results.status=failed`、report artifact；execution `completedCount` 2/2 → status=completed。
- Runs 列表/详情页：2.5s 轮询，显示状态、进度、case 失败分类、HTML report 路径。
- 说明：测试计划 v1/v2 的断言基于旧 example.com 页面（“More information...”/“Example Domain”），当前页面已变化，所以两个 case 失败；这是测试内容过期，不是执行链路故障。
