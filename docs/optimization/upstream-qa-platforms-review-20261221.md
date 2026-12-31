# Reintest 底层架构评估与改进决策报告

> ⚠️ **历史档案**：本文写于 2026-12-21，描述当时的旧多 Agent 架构（discovery / planner / healer / Evidence Brief 等）。这些组件已于 2026-12-30 移除，现行架构以仓库根 `AGENTS.md` §1.1/§1.2 为准。本文仅保留历史研究与决策价值，不代表现行实现。
>
> 特别是 §3『Reintest 现状对照』、§6『明确保留项』、§7 路线图均为升级前快照，其中要求保留的 run_specialist / Evidence Brief / planner gap gate 等组件已删除，不得作为现行 invariant 依据。

> 证据口径：Reintest 当前工作树（`/Volumes/ssd/projects-work/reintest`，含未提交的 `backend/db/migrations/0032_script_validation_state.sql`，`DEFAULT_AGENTS_VERSION = 29`）；参考项目在 `/tmp/reintest-upstream/{hercules,autonoma,waterfall,qa-agent,supercheck}`。许可：Hercules/Waterfall Apache-2.0，Autonoma BUSL-1.1，Supercheck AGPL-3.0，qa-agent FSL-1.1-Apache-2.0 —— 只重实现模式，不复制代码。

---

## 1. 一句话结论 / 执行摘要

**Reintest 的核心架构成立，不建议推翻重构。** 建议路线：**核心保留 + 少数边界替换 + 契约收紧 + 观测数据补真**。

Reintest 的核心模型——自然语言用例为唯一事实源 → 变更走提案并经用户确认 → 编译为独立 Playwright Python 脚本 → 确定性 runner 执行 → 证据 → 确定性失败分类 → Healer 提案 → 用户确认后验证——五个参考项目无一同时具备。Hercules 依赖模型决策、无跨运行自愈、无多租户；Autonoma 是纯视觉 agent 且**无人工审批门**、昂贵；Supercheck 脚本优先、AI 修复一次性且不验证；Waterfall 硬编码七阶段流水线、明文凭据、无 ACL；qa-agent 只是嵌入库。Reintest 在**审批安全、确定性执行、可导出性、失败路由**上领先或恰当不同，必须保护（第 6 节）。

但当前有 5 类结构性欠账，多为可复现的真实缺陷：
1. **隔离与安全**：生成脚本/验证 harness/grounding 全在宿主机以 `python3` 运行（`backend/runner/src/worker.ts`、`backend/runner/engine/run_script_case.py`、`backend/agent/src/script-verify.ts`、`backend/agent/src/agents/grounding.ts`）；加密代码四处复制且无 AAD/key 版本；`secrets` 无 `(environment_id, kind)` 唯一约束；REST 授权散落（viewer 可 rerun、test-list 可注入任意 projectId、uploads 无归属、artifact 路径 `startsWith` 无 realpath、Gitea 全局 token）。
2. **判定诚实性**：runner 以 exit code 为 verdict；`save_test_code` 在校验后用正则静默改写（含 `to_be_visible→to_be_attached`、`force=True` 削弱断言）；Healer 断言强度只比数量；4 套失败词表；`prepareHeal` 硬编码 `retried:false` 使 `likely_flaky` 不可达。
3. **版本与审批语义**：`/plan/edits` **原地改已 applied 版本**不重算 hash/清脚本状态；`plan_versions` 无“一 plan 一 applied”，apply 无行锁 CAS；Healer 归属靠“5 秒内最新 proposed”猜；提案复制丢 `script_*` 状态。
4. **执行平面**：文档宣称的 executor/generator Pi agent 从未实例化，codegen 是直连 `/chat/completions` 单次调用；runner 无 attempt/租约/fencing，崩溃留永久 `running`；整案重试重复已 dispatch 副作用、留过期报告。
5. **证据与评测**：生产 runner 无失败时刻快照；`/v1/eval/summary` 多个指标公式错误；无 fixture 评测；`pnpm test` 只有静态检查 + 1 个 plan 测试。

**结论：不推翻底层**（不整站重写、不换 Pi runtime、不换视觉 agent、不上 Temporal/K8s）。**替换/重构只在 3 个边界**：(a) 执行载体→逐 case 硬化 Docker 容器 + 密钥封包 v2；(b) 脚本/断言契约→单一校验器、移除改写、断言出处、无断言执行不算通过；(c) 计划版本→不可变快照 + CAS apply + 显式来源（**不做**统一审批账本重写）。其余为增量改进。20 条已验证提案几乎只覆盖 Playwright Web E2E；非浏览器测试面、录制/探索来源、运行时动作级弹性、持久执行恢复、LLM provider/成本/出口 5 块空白以 G 系列补齐。

---

## 2. 五个参考项目各自最值得学的东西

### 2.1 Hercules（v2.3.0，Apache-2.0）
**定位与成熟度**：纪律性最好之一（172 个 v2 测试文件 / 2,277 测试），命题是“模型读与判断，确定性代码执行与校验事实”：整 case 读成 intent → Plan（author/inferred criteria、风险、覆盖审计、lint）→ LangGraph FSM（感知→决策→置信门→动作→验证→恢复）→ Set-of-Mark 快照。代价：处处依赖可用模型、JEV/OpenRouter 耦合、`step_graph.py` 2,556 行过度复杂、无跨运行持久自愈、单用户、无委派体系。

| 机制 | 证据 | Reintest 取舍 |
|---|---|---|
| 类型化 DecisionRequest + 枚举候选 + 置信门 | `decide/contract.py`、`engine/gate.py` | 用于修复路由/语义判断点；不换确定性 runner |
| 断言账本 + expected 来自步骤原文（`_in_words` 在 `engine/plan.py`）+ `unverified` 不算 pass | `engine/verify.py`、`engine/judge.py`、`cases/models.py` | **高价值**；中文用例需双语/证据归一化 |
| 显式 Plan：author/inferred、独立覆盖审计、事实 lint、版本化缓存、Amendment | `cases/plan.py`、`engine/coverage.py`、`engine/lint.py` | 采纳到计划审计（先 warning） |
| walker（frame/shadow/modal/inert/dialog/scroll/消息）+ live 唯一 locator/断言形态 + resolve 链 | `perceive/{walker.js,snapshot.py,locators.py}`、`cases/automation.py` | 借观测格式/回退链；不整体移植 walker |
| 动作级有界恢复、字段事实/同义重格式化、提交后复验、“已 dispatch 点击不重复” | `engine/step_graph.py`、`act/browser.py` | **采纳**到运行时弹性 |
| 严格证据布局 + 独立公开基准（独立 oracle、expected fail_step、负向 false-pass、repeat/flaky） | `engine/evidence.py`、`bench/public/*` | **采纳基准协议** |
| egress 策略、secret-by-name、截图遮盖、子进程最小 env、loopback+token+CSP | `kernel/settings.py`、`kernel/child_env.py`、`perceive/screen_guard.py`、`daemon/security.py` | 采纳出口/遮盖/env；不照搬 LangGraph/daemon |
| Explore：代码枚举 levers、ScopeGuard、分层 oracle、新浏览器 3 次回放、最小化、ledger、reverify | `explore/*`、`bench/explore/` | 选择性借鉴（ScopeGuard、确定性 oracle、seeded bench）；完整 swarm/多账号不适合单账号边界 |
| RunControl 暂停/跳过/重试/四类审批 | `engine/control.py` | **不采纳**到 headless 已编译脚本 runner；仅借“超时=拒绝、人工等待不计时” |

### 2.2 Autonoma（BUSL-1.1）
**定位与成熟度**：大型 monorepo（约 2,478 个 TS/TSX，97 Prisma model，282 迁移目录），截图视觉 agent（无选择器/无生成脚本）+ PR 预览 + Temporal 分析流水线。状态机/证据/评测强；但执行昂贵不可导出（113 页 onboarding→440 测试约 $157）、**无审批门**（自动写入/promote/发 PR 评论）、文档漂移、checkout 缺 eval 基类源文件、许可限制商业复用。

| 机制 | 证据 | 取舍 |
|---|---|---|
| 七值 verdict SSOT + 两平面（app_health/coverage）+ 代码推导 PR 状态 | `packages/types/src/schemas/analysis.ts`、`packages/analysis/src/verdict.ts` | 借鉴为 run/report 统一状态 |
| 有界 self-heal：persist-before-act、priorPass、耗尽回退、plan_mismatch/invalid_test | `packages/workflow/src/workflows/investigator.workflow.ts` | 采纳 persist-before-act/priorPass/预算；**拒绝**自动 revert 用户已应用版本与自动 promote |
| 分类器证据契约 INV1-5 + 无 fallback verdict 则 containment | `packages/diffs/src/analysis/classify/*` | **借鉴**到 Healer/失败归因 |
| 追加式 Classification/IssueVersion + current 指针 + Reporter 覆盖保证 | `schema.prisma`、`packages/diffs/src/analysis/report/*` | 采纳 attempt 追加与覆盖不变量（可重试错误） |
| 结构化 TestSpec + 预算/claims 去重/rubric 评审 | `apps/cli/src/agents/05-test-generator/*` | 借 schema 级约束（占位符/指导回声/弱断言）；location 是视觉概念不移植 |
| 不可变 snapshot + CAS promote + 3-way merge | `packages/test-suite/src/open-snapshot.ts` | 先做 Reintest plan 不可变 + CAS，不需 PR merge |
| production-failure capture → scored replay eval（同 builder 冻结、确定性先于 judge、混淆矩阵、MIN_SUPPORT） | `apps/workers/diffs/evals/*` | **高价值**语料来源 |
| Agent-core：类型化错误带 transcript/partial、预算、compaction、fatal/fixable | `packages/agent-core/src/agent/*` | 借用为 Pi 外层约定 |
| AEAD 绑定 `(appId,key)`、MCP write guard standDown | `packages/secrets/README.md`、`secret-cipher.ts`、`apps/api/src/mcp/write-guard.ts` | 采纳 AAD；不引入 KMS |
| Scenario Factory（up/down、HMAC、testRunId、TTL） | `packages/scenario/*` | 仅借 run token/清理契约 |

### 2.3 Waterfall（Apache-2.0，Beta）
**定位与成熟度**：Flask 单体 + MySQL + 项目 Git 的 Playwright “可视化工作台”，核心是七阶段流水线 + 文件/DB 双版本 + 人工检查点。723 Python 测试 + 20 Node VM 测试，但迁移中途（`app.py` ~16,600 行）；**目标凭据明文入库并进 prompt/seed 脚本**；OpenCode `external_directory: allow`；无 per-user ACL；生成脚本/setup 与 Flask 同容器同 UID；无队列/多实例/指标/eval。

| 机制 | 证据 | 取舍 |
|---|---|---|
| 单条目追加式状态机 + **verified-revision 才能进 suite** | `agent/script_preparation.py`（`_begin_stage`/`_mark_ready`） | **高价值**，对应脚本验证状态 + 调度门禁 |
| 乐观 CAS（`expected_revision_id`）+ 目标租约 `GET_LOCK` + worker 租约恢复（中断→awaiting_human，不盲目重放） | `script_preparation.py`、`target_lease.py`、`repository.py`、`manager.py` | 采纳“模糊副作用转人工”到 stale/heal 恢复 |
| 候选文件 diff-scope 快照 + 原子替换 + 回滚 | `operations.py`、`app.py` finalize/restore | 借鉴脚本写入范围/回滚 |
| 内容感知完成探针（基线变化+两次稳定观察+schema） | `generation/completion.py` | 低优先 |
| 流式批处理持久化 + 文件为真相 + DB 尾快照 | `agent/output_buffer.py`、`stream_consumer.py` | 可选 |
| 静态默认拒绝 endpoint×method 权限表 + 契约测试 | `auth/model.py`、`web/auth.py`、`tests/test_auth_policy.py` | **直接采纳**到 P0-6 |
| 脱敏有界诊断包 + 清单 | `agent/diagnostics.py` | 采纳为证据导出格式 |
| 先校验全部冲突再写入 | `generation/cases.py` | 借提案写入 |
| page_inventory 字段（write_risk/baseline_required） | `page_inventory/model.py` | 仅借字段；**scanner 未实现**（手工/文档导入） |

### 2.4 qa-agent / passmark（FSL-1.1-Apache-2.0）
**定位与成熟度**：不是平台/CLI，是约 9.9k LOC 嵌入库：AI 工具循环操作 ARIA 快照、Redis 缓存+效果回退 AI、多模型共识断言、截图 CUA、AI waitUntil、2,520 行 AST 解释器、占位符/邮件 OTP。CHANGELOG 与源码有落差（`generatePlaywrightTest` 不存在，多处死代码），测试全 mock，凭据进 prompt，缓存代码 `new Function` 拼装转义不全，全局可变配置。

| 机制 | 证据 | 取舍 |
|---|---|---|
| 动作后/错误均附最新 ARIA 快照 | `src/tools.ts` `withSnapshot`、`src/prompts/index.ts` | 借到 browser tool：错误必带新快照（Reintest 是 CDP） |
| 分层配置 + 规范 model 别名（step>call>global>default） | `src/config.ts`、`src/models.ts` | 仅借纯解析，不引入多网关/单例 |
| 缓存执行→效果校验→不符回退 AI | `src/index.ts`、`src/utils/index.ts` `verifyActionEffect` | 借“执行后校验效果”；**拒绝** `new Function` 与全局共享 key |
| 多模型共识断言 + 分歧策略 | `src/assertion.ts` | **仅语义/视觉可选**；确定性断言绝不交模型 |
| MutationObserver 稳定化、TabManager、AI waitUntil | `src/utils/{index,tab-manager}.ts` | 稳定化/多 tab **采纳**；waitUntil 低优先 fallback |
| AST 白名单解释器 | `src/utils/secure-script-runner.ts` | 仅作提交前 lint，**不是安全边界** |
| 作用域占位符 + 懒 OTP | `src/data-cache.ts`、`email.ts`、`extract.ts` | 后置且限已配置账号，单账号边界拒绝注册新用户 |
| 视频断言 | `src/video.ts` | **暂缓/不作门禁**（非确定性/上传/隐私） |

### 2.5 Supercheck（v1.8.1，AGPL-3.0）
**定位与成熟度**：成熟“测试+监控+AI SRE”平台；测试是**脚本优先**（无 NL 层/planner/语义哈希），AI 测试修复一次性且**不验证**；AI SRE 与基础设施很成熟（~1,281 spec、133 DB 测试、70 E2E）；生产隔离强依赖 K8s+gVisor。

| 机制 | 证据 | 取舍 |
|---|---|---|
| 证据门控结构化输出：未知证据 ID 丢弃、无引用假设降级 inconclusive、部分运行不落结论 | `app/src/sre/lib/investigation-output.ts`、`investigation-runner.ts` | **高价值**：Healer 引用真实 artifact/step ID |
| 不可信内容围栏 + 通用规则 | `app/src/sre/lib/untrusted-content.ts` | 采纳但保留换行/缩进，不 blanket 包 JSON |
| 硬预算 + 最后一步无工具 + finishReason 校验 | `sre/lib/{budget-manager,agent-runner}.ts` | 借鉴到 supervisor；Pi 无 stopWhen 需 tool_call gate |
| DB 构造审批卡 + TTL + 抢占 claim + 同 handler | `app/src/lib/sre/copilot-actions.ts` | 借 claim/preview 行为给 pending/plan apply；**不做统一账本重写**；10min TTL 不适合长审阅 |
| 硬化 K8s Job + egress-guard fail-closed + tar 校验 | `worker/src/common/security/container-executor.service.ts`、`egress-guard.ts` | Docker 采纳硬化参数；K8s/gVisor 作可选 |
| run-callback fencing + 终态写保护 | `worker/src/execution/services/run-callback.ts`、`db.service.ts` | **高价值**：Reintest 缺 attempt/fencing |
| 容量预留租约、确定性 scheduler + repair sweep、tick 幂等键 | `execution-admission.service.ts`、`app/src/lib/job-scheduler.ts`、`monitor-scheduler.ts` | 先做轻量幂等/claim；完整容量层后置 |
| 删除可见性 helper + 构建失败 allowlist | `app/src/lib/deletion/visibility.ts`、`visibility.spec.ts` | 采纳到软删除查询 |
| 受治理 MCP（默认关、consent∩token∩live RBAC、只读+提案、无参数审计） | `app/src/lib/mcp/*` | 后置 P2 |
| CLI 作为 agent 接口（`discover`/纯 `onboard`/`skills`/`agent install`） | `cli/src/commands/*` | 后置 P2 |
| 确定性 eval fixture + 加权评分 + 独立 grader + CI 门禁 | `app/src/sre/eval/*` | 采纳确定性/独立 grader 原则；LLM judge 不做主门禁 |
| 录制器 origin allowlist + sender 绑定 + `ext_` 窄 key | `recorder/.../message-security.ts`、`api/extension/auth/route.ts` | 后置录制器安全设计，不 vendoring playwright-crx |

---

## 3. Reintest 现状对照

| 维度 | Reintest 现状（证据） | 判断 | 主要参考 |
|---|---|---|---|
| Agent 编排 | Pi SDK + 工作区注册表、同 system 动态发现、`run_specialist`、depth 1、预算/部分快照、Evidence Brief、planner gap gate | **领先/恰当不同**；但 orchestrator 无预算/共享 abort，skill 按 key 硬编码，无 capability | Hercules typed roles；Autonoma agent-core |
| 用例/脚本生成 | NL 源真相、语义哈希复用、提案审批、独立 Python + `@@ts-step`、生成期 live verify | **领先**：语义哈希+审批+可导出；**落后**：codegen 直连 LLM、校验后改写、4 处校验/分类分裂、`script_*` 丢失、`/plan/edits` 原地改 applied | Hercules 断言账本/Plan；Autonoma TestSpec；Supercheck 无 NL 层 |
| 执行运行时 | BullMQ+outbox+runner 链、epoch CAS、minimal env、step 证据/视频、15min 超时 | **结构性落后**：脚本/verify 宿主运行（仅 bash 有 Docker）；无进程组/attempt/fencing；重试重复副作用；报告 insert-only 过期；无恢复 | Supercheck 容器/fencing；Hercules 进程组；Waterfall 租约 |
| 验证/修复 | 确定性 7 类分类 + `heal_runs` 状态机/one-active/预算/审批 + healer 计数守卫 | **领先**：确定性预分类+审批+验证闭环优于 Supercheck/Waterfall；**落后**：verdict=exit code、`retried:false`、Healer 证据读 active plan、5 秒归属、失败证据弱（实测 70% 失败是断言/定位超时） | Hercules 证据/预算/动作级；Autonoma persist-before-act |
| 数据模型/平台 | Postgres+Drizzle、workspace→project→plan_version→case、session/events/pending/heal/eval、项目记忆、session 私有 | **领先**：记忆治理与 session ACL 五项目都没有；**落后**：plan_version 可变、迁移 snapshot 止于 0023 且 0032 未提交、无 attempt 表/无统一约束 | Autonoma append-only；Waterfall revision CAS/verified gate |
| 可观测/评测 | session_events 单调 seq、SSE、eval_* 三表、HTML 报告 | **结构性落后**：无失败时刻快照；eval 公式多处错（M1 计数、M3 无归属、M4 混乱、M5 硬编码 0、X4=G5）；三份 writer；无 fixture/bench；无前端消费 | Hercules 证据/bench；Autonoma capture；Supercheck eval 门禁 |
| 可扩展性/安全 | 双平面、`EXECUTION_FORBIDDEN_TOOLS`、secret card、路径策略、bash 沙箱 | **领先**：审批/密钥/session 隔离强于全部；**落后**：REST 授权散落（rerun/list/uploads/artifact/Gitea）；加密四处无 AAD 无轮换；无外部受控集成 | Supercheck rbac/MCP/容器；Waterfall 权限契约；Autonoma AEAD |

---

## 4. 建议清单（核心）

### 4.0 立项前必须知道的核验修正（避免按错误事实决策）

| 流行说法 | 核验事实（设计口径） |
|---|---|
| “validated hash 与落盘不一致” | validated hash 取落盘字节（`codegen.ts` 读回后算）；真实问题是校验后改写、两校验器分裂、指纹过窄、提案丢 6 个 `script_*` 列 |
| “Pi 1.8 无 compaction” | 默认已启用（reserve 16384/keepRecent 20000，默认 128k 估算）；缺的是模型 `contextWindow/maxTokens`、compaction 事件与 token 可见、orchestrator token 汇总 |
| “runner 有 product_defect” | `run_script_case.py` 仅 `script_error/environment_issue/test_fragility`；shared 的 `product_defect` 无生产者 |
| “同 dispatch 独立类可并发改同 mutates” | 同 dispatch 内 union 成同 chain 串行；并发只跨 execution 或元数据缺失 |
| “跨组件依赖边被丢是 bug” | 仅 auth 前置边有意排除 union/本地拓扑（设计如此） |
| “eval_codegen_runs 覆盖 attempt 历史” | repair/verify 已写 `stages`/`repairRounds`；仅同 `(execution,case)` 重录才覆盖 |
| “runner 继承宿主模型 key” | `buildMinimalHostEnv` 已剥离 `LLM_*`；暴露是宿主 FS/网络/凭据文件/共享 `/tmp` 状态 |
| “已有统一审批账本 / `request_heal`” | 无统一账本（pending_actions/plan_versions/project_context/heal_runs 四处）；`request_heal` 已移除且 check 禁止 |
| “plan_proposal 无 ID / heal 无 plan_version_id” | 事件带 planVersionId；heal_runs 有 FK 但靠 5 秒启发式填，save_test_code 仍猜最新 proposed |
| “apply 只允许 proposed” | 只拒 archived；无行锁/无唯一 applied；但 pending confirm/reject 已有 CAS+幂等（保留） |
| “Waterfall 有自动 scanner / Autonoma eval 可直接跑” | scanner 未实现（手工/文档导入）；快照缺 eval 基类源文件，只读模式重实现 |
| “M5=重复率 / X4 含 session tokens” | 精确重复 emit 前抛错；`plan.proposed` 只有 `overlapWarningCount`；orchestrator 无 tokens |
| “统一账本/容量租约/schema 级 workspace_id/RLS 一次做完” | 均 L 级且依赖前置，按本报告拆期 |

### 4.1 优先级总览

| ID | 标题 | 类型 | 工作量 | 来源 |
|---|---|---|---|---|
| P0-1 | 逐 case 硬化执行沙箱 + 密钥封包 v2 | 替换+重构 | L（M+M） | P9、P19 |
| P0-2 | 单一脚本契约、移除校验后改写、验证状态/指纹贯通 | 重构 | L（M+M） | P1、P5、P12 |
| P0-3 | 断言出处账本 + 无断言执行不算通过 | 重构 | L（M+M） | P13 |
| P0-4 | 计划版本不可变 + CAS apply + 提案来源与脚本状态保留 | 重构 | L（M+） | P2、P18 |
| P0-5 | 失败归因、heal 证据钉住、重试后置、attempt 与 likely_flaky | 重构 | L（M+M） | P10、P14 |
| P0-6 | 集中授权与租户隔离漏洞修复 | 重构 | M | P17 |
| P0-7 | 终态/abort/heal finalize 状态机修复 | 增量 | S | P3 即时 |
| P0-8 | eval 指标修复 + 写手合并 + 纯函数测试 | 增量 | M | P15 Stage1 |
| P1-1 | 受监督运行时边界 + 不可信围栏 + 共享 abort | 增量 | M | P3 其余 |
| P1-2 | 声明式 skills + action-scoped `save_test_code` | 增量 | M | P4 |
| P1-3 | 提案期确定性 case-lint（warning-only） | 增量 | S/M | P6 |
| P1-4 | Page Inventory MVP + grounding probe 修复 | 重构 | M | P7 |
| P1-5 | 幂等 + schedule tick + 依赖失败传播 + retry/report 顺序 | 重构 | M | P11 |
| P1-6 | 失败时刻证据 + 最小 manifest + 报告 + orchestrator token | 增量 | M | P16 |
| P1-7 | LLM provider / capability / 成本层 | 重构 | M/L | G（LLM 治理） |
| P1-8 | 运行时浏览器弹性共享层 + Pi browser tool 升级 | 重构 | M/L | G（运行时弹性） |
| P1-9 | Web 质量面（a11y/layout/visual + verified fix） | 增量 | M | G（质量） |
| P1-10 | 小型确定性 eval fixtures | 增量 | M | P15 Stage2 |
| P1-11 | 项目级 scoped API key + CI 只读运行入口 | 增量 | M | P20 Phase1-2 |
| P2-1 | 测试数据契约 Phase 1 子集 | 增量 | M | P8 |
| P2-2 | API + 只读 SQL 声明式步骤 | 增量 | L | G（非浏览器） |
| P2-3 | FlowTrace + recorder server + explore MVP + seeded bench | 增量 | L | G（非 authored） |
| P2-4 | 持久执行进阶：fencing/sweeper/事件 hub/scheduler repair | 增量 | L | G（持久执行）、P11/P16 余项 |
| P2-5 | eval 扩展：独立 oracle、负向 false-pass、acceptance manifest | 增量 | L | P15 Stage3 |
| P2-6 | LLM usage ledger / 视频优化 / artifact retention | 增量 | M | P16b/c |
| P2-7 | 只读 MCP + repo_connections + webhooks（有消费者时） | 增量 | L | P20 余项 |
| P2-8 | 审批/计划余项：pending 过期、审批只读聚合、版本保留 | 重构 | M | P2、P18 余项 |
| P2-9 | 数据治理余项：定向 workspace_id、RLS、审计事务化、迁移基线 | 增量 | M/L | P17 余项 |
| P2-10 | 结构化用例契约 Phase 2 + rubric/语义去重 | 重构 | L | P6 余项 |
| P2-11 | CLI / bootstrap / repo-driven test-generation / PR 预览生命周期 | 增量 | M/L | 次要未覆盖面 |

### P0 详情

**P0-1【替换+重构】逐 case 硬化执行沙箱 + 密钥封包 v2（P9+P19）**
- 证据：生成/verify/grounding 均宿主机 `python3`（`runner/src/worker.ts`、`run_script_case.py`、`script-verify.ts`、`grounding.ts`）；`sandbox.ts` 仅 bash 且缺 cap-drop/no-new-privileges；加密四处（api/agent/runner crypto + runner auth storage-state）无 AAD/kid；`secrets` 无唯一约束，4 处 delete-then-insert（`tools.ts`、`routes/pending.ts` ×2、`routes/projects.ts`）。核验：env 已最小化，别按 env 泄漏立项；风险是宿主 FS/网络/共享 `/tmp`。上游 Supercheck `container-executor.service.ts`、Hercules 进程组/私有输入/`screen_guard.py`、Autonoma `secret-cipher.ts`。
- 改动：Track A 先做共享 `packages/shared/src/secret-crypto.ts` v2（kid + AAD=`workspace|environment|kind`，legacy 只读后重加密）、先查重再加部分唯一索引、4 处改 upsert。Track B 固定镜像的 Docker 执行器（`--rm --init --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp --tmpfs /dev/shm --pids-limit --memory --cpus --user`；仅挂该 case input ro/out rw/work；不暴露 docker.sock 给脚本容器）；保留脚本 env 契约，容器内可信入口从只读 0600 私有文件导出；`RUNNER_ISOLATION=host|docker|required`；超时杀容器（host fallback 杀进程组）；产物路径兼容现有绝对路径，资产 API 加 realpath/no-follow；隔离失败分类 tooling/infra 不走 heal；同镜像先 verify 后 runner，grounding 次之；egress 允许列表后置（Docker 需内网+代理，不照搬 K8s egress-guard）。
- 收益：脚本不能读宿主/他 case、不能任意出网/访问内网；证据不意外泄凭据；密文不可跨行复用、并发写单行、可轮换。度量：恶意脚本矩阵、跨 case 拒绝、`/tmp` 隔离、启动延迟。
- 风险：runner 需 Docker/socket-proxy；内网/localhost 映射；6×3 并发放大启动/内存需全局上限；镜像维护；不复用长驻 bash 容器；不改脚本契约/审批/Pi 权限。
- 工作量：A M；B L。
- 迁移/验证：① crypto 单测（跨行/跨环境换密文失败、并发写单行、旧值可读、轮换）② 构建钉住镜像，容器化 verify 对比诊断 ③ 容器化 runner ④ 生产默认 required。测试：读 `.env`/`/proc` caveat/宿主写/DB/Redis/跨 case/非授权域名、超时无孤儿、产物 symlink 逃逸、证据不含密码；`smoke:sandbox` + 四检查。

**P0-1 容量与资源模型（300 用例场景，避免"每用例一个常驻沙箱"的误解）**
- **不是 300 个并发容器**：当前 runner 每进程 `EXECUTION_CONCURRENCY` 默认 3、上限 8（`backend/runner/src/worker.ts:892-899`）；一个 worker 槽一次只跑一个 chain 作业，chain 内用例串行（`handleChain`）。因此峰值执行容器数 = 并发槽数（+ 小型 warm pool），与用例总数无关。
- **总量是"尝试数"而非"用例数"**：300 用例一次运行的沙箱启动次数 ≈ 300 次 verify + 300 次执行 + 重试/Heal 轮次（约 600–1200 次尝试）。容器按 attempt 创建、结束即 `--rm` 删除，按 label 扫孤儿；同一时刻仍只占并发槽。
- **单容器资源上限**：Chromium 400–900MB（录视频 +100–300MB），Python/Node 100–200MB → 容器 `--memory=1536m~2g`（swap 同值）、`--cpus=1~2`、`/dev/shm` 512MB~1g、`--pids-limit=512~1024`；OOM/启动失败归 `tooling/infra`，不走 Heal。
- **宿主机预算**：并发 3 需约 9–11GB / 8–10 vCPU（含 agent/DB/Redis/runner 预留约 4–5GB、4 核）；并发 8 需约 16–20GB / 12–20 vCPU。多 runner 副本必须加 Redis 全局槽位信号量或每主机单 runner，否则各副本并发会相乘；容器 limit 只作兜底。建议公式：`并发 = min(EXECUTION_CONCURRENCY, floor((RAM-预留)/单例上限), floor(CPU/单例 CPU))`。
- **启动开销**：本地镜像下 `docker create+start` 约 0.2–1s（macOS Docker Desktop 可能 0.5–2s）；Playwright 浏览器启动本来就有，不额外增加。按 0.5–1.5s/attempt 估算，900 次尝试约 7.5–22.5 分钟 CPU 时间，并发 8 摊到约 1–3 分钟墙钟；相对 300×30s 的用例主体约 3–8%。若用例普遍 <5s（占比可达 10–30%）或实测开销 >10%，再加 **warm pool**（预 create 不 start，占内存极小）或退化为"按槽位复用的容器池 + 每 case 清理工作目录/新建 browser context/清 tmpfs"（隔离弱于 per-attempt，仅作实测后的降级档）。
- **verify 与 run 分池或共享全局槽位**：300 用例的 live verify 也会产生 300 次容器尝试，不能与执行队列各自无上限并发；给 verify 单独并发（如 2–4）或共享同一容量租约。
- **磁盘与网络**：300 用例 × 10–30MB 产物（视频最大）≈ 3–9GB/次运行，`artifacts.expiresAt` 未落地，需写入保留策略与按 run 清理；runner 容器不能用 `SANDBOX_NETWORK=none`（Agent 会话沙箱可以），需目标站点网络与 `host.docker.internal`（localhost 目标）映射，egress 允许列表后置。
- **真正的并行瓶颈是调度**：300 用例若依赖/写冲突串成一条 chain，无论多少沙箱都只能串行；提高并发只对独立 chain 有效。先度量 chain 数、平均 case 时长、peak slots，再决定 `EXECUTION_CONCURRENCY` 与镜像规格。

**P0-2【重构】单一脚本契约、移除校验后改写、验证状态/指纹贯通（P1 Stage0/1+P5a+P12 Phase1）**
- 证据：`script-writer.ts` 校验后 `tools.ts` `save_test_code` 又跑 `enrichLocators`/`hardenGeneratedCode`（`to_be_visible→to_be_attached`、`check(force=True)`、登录 `no_wait_after`、COMMON_LABELS 含 `/books|/shelves`）再校验落库；runner 另有一处 `playwright.async` 改写；提案复制丢 `script_status/failure_kind/diagnostics/code_hash/validated_at/validation_env`（0032 未提交）；`scriptEnvFingerprint` 仅三字段；`/plan/edits` 不重算 hash；`reuse_only` 不看 `script_status`；死 `backend/api/src/codegen.ts` + 坏 `test:skill`。上游 Hercules `verify.py`/`locators.py`、Waterfall verified-revision。
- 改动：① 单一 Python `ast+tokenize` 校验器（anchors 是注释，纯 AST 不够）+ TS 薄封装，统一供 script-writer/save_test_code/verify；删死 codegen、修/撤 test:skill；② 删除断言/动作性削弱改写，换 prompt/skill + grounding 证据；若保留语义中性 transform 必须在**校验前**显式执行并记 `transformations[]`，修 brittle regex；③ `persistScriptArtifact` 服务（按 `(planVersionId, caseKey)` 只写脚本列），codegen 不再建假 `agent_sessions`；④ 缓存：统一落盘字节 hash；指纹加登录选择器/非敏感变量/项目指令 hash/契约版本/prompt-skill hash（不存明文密码 hash）；提案复制保留 `script_*`（语义未变且代码一致）；PATCH/POST/`/plan/edits` 统一 `recomputeCaseScriptIdentity`；`reuse_only` 要求 validated+指纹一致否则 skip 警告；⑤ 先校验内存候选、通过才提升 `generated_code`，失败留上一可用脚本；⑥ provider 统一 `resolvePiProvider`，删 `providerBaseUrl`/硬编码 `DeepSeek-V4.1-Flash-1017`，`pi-models.json` 分片/内存化；`PiExecutionAdapter` 仅 benchmark spike（非默认）。
- 收益：验证字节=落盘=执行；断言不被平台削弱；未变脚本保留缓存；失败脚本不被 schedule 直接跑；删死代码/重复 provider。
- 风险：移除改写或提首轮失败率（fixture 比 G1/G2）；严格出处先 warn；**不要** bump `TEST_CASE_HASH_VERSION`；Pi 无 maxSteps/stopWhen/maxOutputTokens，adapter 用 tool_call gate + 模型配置，不急默认化。
- 工作量：L（Stage0 M）。
- 迁移/验证：contract+去改写+状态修复+指纹 v2+dispatch gate+删死代码 → `check:script-contract` + fixture 语料入 `pnpm test` → 提案/编辑状态矩阵测试 → adapter bench（p50/p95、G1、repair、token）胜出才切。

**P0-3【重构】断言出处账本 + 无断言执行不算通过（P13）**
- 证据：`run_script_case.py` status 初始 passed 仅非零退出翻转；步骤靠 traceback 行号；失败后不补发；`validateStructure` 只查 anchor slice 有 `await expect(`，不查出处；生成 prompt 允许“断言最接近观测行为”（与 skill 矛盾）；save_test_code 只比数量；Healer `update_test_cases` 只比断言步骤数。上游 Hercules `verify.py` LedgerEntry、`judge.py` 置信带、`_passed_is_clean`（注意它不要求 assertions.total>0）。
- 改动：① `packages/shared/src/assertion-ledger.ts`：literal-bearing 期望必须落地在**整条用例定义/占位符/已记录双语映射**；structural 绑定 target；provenance 只能作者/平台指定（不能模型自证绕过）；② runner 在用户 import 前 patch `playwright.async_api.expect` 透明包装：保持超时/否定/异常语义，记录 `{seq,anchor,matcher,expected,actual?,verdict,error}`，失败先记再 re-raise（防吞异常 exit 0）；未执行锚点 `skipped/unverified`；先 warn-only 再判 exit 0 缺断言为 `failureClass='assertion_unverified'`（先不加 `case_status` 枚举）；③ 失败后补 skipped；instrumentation 失败→tooling；④ Healer 守卫升级 AssertionSpec 结构比较，期望变更显式标在提案差异；⑤ 可选 `semantic` 断言才服务端 judge，绝不覆盖确定性断言。
- 收益：exit 0 未断言/弱断言假通过归零；Healer 不能静默削弱；证据有 expected/actual；trace 完整。
- 风险：Playwright Python 版本敏感；中文+英文 UI 需双语归一；条件分支锚点要 optional 元数据；不用 `TEST_CASE_HASH_VERSION` 做锚点版本（独立 `ASSERTION_CONTRACT_VERSION`）；`case_status` 枚举影响执行终态/heal/看板/前端。
- 工作量：L（P13A M）。
- 迁移/验证：静态 grounding+去改写+Healer 比较（warn）→ runner 账本 log-only → 启用 unverified→failed + UI/报告/终态 → 负向 fixtures（early return/跳分支/吞异常/同数弱化/Healer 弱化被拒）入 `pnpm test` + browser-skill。

**P0-4【重构】计划版本不可变 + CAS apply + 提案来源与脚本状态保留（P2+P18）**
- 证据：`/plan/edits` 原地改 applied 版本、只更 `strategy` 不重算 hash/清脚本；`plan/apply` 无 `FOR UPDATE`、仅拒 archived、无唯一 applied；`plan_versions` 只 `(planId,version)` 唯一；`submitCaseProposal` `max+1` 无锁、丢 `script_*`、跨 session archive proposed；`save_test_code` healer 取全项目最新 proposed；`findHealerProposedVersion` 5 秒/最新 5 个；前端提案卡不核对 planVersionId，reject 忽略 `response.ok`；YAML 删除无 diff 静默无效。核验：事件带 planVersionId；heal_runs 有 plan_version_id FK 但启发式填；pending CAS+幂等已有；prepareDispatch 已固定 planVersionId；**不做统一账本**；脚本列是可变 artifact 缓存，不可变指 NL 定义。上游 Waterfall CAS/`_mark_ready`、Autonoma append-only。
- 改动：① 迁移：cleanup 重复 applied 后加部分唯一 `plan_versions_one_applied_uq`；`plan_versions` 加 nullable `source/session_id/agent_key/heal_run_id/parent_version_id`；② `plan-version-service`：所有编辑路径锁 `plans` 行后复制新版本（NL 定义冻结；未变 case 复制 hash/code/`script_*`，语义变清空），立即应用或返回新 versionId；③ apply/reject 条件 CAS（`status='proposed'` + 行锁 + 唯一 applied 兜底），冲突 409；④ 提案记录来源+`healRunIds`；`save_test_code` 只针对本 session/heal proposed；删 5 秒扫描/latest-proposed；`buildHealEvidence`/generator 验证用 `executions.planVersionId`（漂移上报需用户选）；⑤ 前端绑 planVersionId、展示 superseded/applied、校验 reject、YAML 删除发 diff/`pruneMissing`；⑥ 只清理无 executions/heal_runs 引用的 archived。
- 收益：执行可重现；并发 apply 单赢家；无陈旧卡；Healer 归属确定；未变脚本不失效缓存；YAML 删除生效。
- 风险：保持编辑立即应用语义（返回新版本）；复制膨胀需保留策略；不做全局一卡；审批/`pending_result` 不变；迁移手写 SQL+journal。
- 工作量：L（Phase A M）。
- 迁移/验证：迁移 0033+service+`script_*` 复制+来源+CAS（并发 apply/reject、并发提案版本、陈旧 base 409、缓存保留）→ 编辑路由+YAML+前端 → runner heal 关闭顺序 → 四检查 + check-session-acl + browser-skill 全流程。

**P0-5【重构】失败归因、heal 证据钉住、重试后置、attempt 历史与 likely_flaky（P10+P14 Phase1）**
- 证据：`heal.ts` `buildHealEvidence` 读 `plans.activeVersion`、`retried:false`、预算只数 `script_issue`；runner `handleJob` 先关 heal 行+写 insert-only 报告，之后才判重试 → 过期报告/瞬态错 heal；重试清空 steps/touches/failure；GET 惰性改 heal；apply-without-run 标 completed；runner 仅 step-end 抓取、无 console/network/失败瞬间、失败后不补步；4 套分类；`product_defect` 无生产者。核验：verify 环境失败已映射；report 仅在终态写（真实问题=顺序/过期/丢证据）。
- 改动：① 共享 `packages/shared/src/failure-taxonomy.ts` `FailureFactsV1`+纯映射（Python 发结构化信号，TS 唯一映射；保留旧字符串别名）；`factualSummary` 代码拼；`likely_flaky` 用真实 retryCount；低置信/无信号暂保留现路由；② 冻结执行三元组（planVersionId/testCaseId/semanticHash/scriptCodeHash/env/artifactIds）+ 传 retried/诊断；③ `runAttempt`/`finalizeOnce` 分离，重试预算完再终态（一次 completedCount、不重开、一次 heal、report upsert）；④ 最小 attempt 记录（先 JSONB，别急给 steps/touches 加 attemptId+UI 大改）；⑤ 失败瞬间捕获（共享 P1-8 helper）；⑥ `applied_unverified` 替代 run=false completed；删 GET 写；⑦ `failCodegenCase` 由 facts 推导非默认 `agent_error`。
- 收益：不误配 plan；flaky 可达；无错 completed/过期报告；attempt 可审计；Healer 见失败瞬间证据；环境/数据失败不空转。
- 风险：状态枚举同步前端/验收脚本；冻结需保留旧版本或 hash；**不自动 revert 用户已应用 plan**；保留 `budgetKey` 语义（generator 预算单列）；failureClass 字符串影响看板/前端 label。
- 工作量：L（Phase1 M）。
- 迁移/验证：① 钉住 planVersionId+真实 retried+顺序+`applied_unverified`+删 GET 写+快照（fixture transient 两 attempt→一次终态→pass→report/heal 更新）② FailureFacts shadow 对比切路由 ③ `heal_attempts`+证据归档+回归 ④ 混淆矩阵/rounds-to-fix/0 自动 promote。

**P0-6【重构】集中授权与租户隔离漏洞修复（P17 P0-A）**
- 证据：`executions.ts` rerun 仅 `findExecutionForUser`（无角色）viewer 可 rerun；`test-lists.ts` items/create 接受任意 projectId，DELETE item 无角色，`/run` 直接 `dispatchCases`，`dispatchExecution` 不校验 project.workspaceId；`uploads.ts` 全局目录无归属返回绝对路径（写入 project settings）；`gitea.ts` 无角色 + 进程级 `GITEA_TOKEN`（agent `workspace.ts` 也用）；4 处资产路由 `startsWith` 无 realpath/symlink、HTML 按 mime 内联；前端 blob `window.open` **不继承 CSP**。上游 Waterfall 静态权限表+契约测试、Supercheck rbac/MCP、Autonoma writeProcedure。
- 改动：① 拆 `createApp()` 可 `inject`；`authz.ts` `ROUTE_POLICY`（`onRoute` 枚举静态覆盖，未登记默认拒）+ principal + `requireProjectAccess/requireListAccess/requireExecutionAccess/requireScheduleAccess`，保留 session/pending creator-private 谓词；② 立即修：rerun member+；list items/create/pins/run 校验 project 属 list workspace（并过滤读）；dispatch 入口校验 workspace；uploads 归属表+workspace 目录+不透明 id（同步 project-sources/前端/deletion）；Gitea 先显式 `SINGLE_TENANT_GITEA` 门控再 `repo_connections` 工作区化（同 agent clone）；③ 4 处资产统一 `resolveContainedPath`（realpath+relative+拒 symlink+仅普通文件）+ MIME allowlist+nosniff；report/step HTML 服务端 sandbox **且** 前端改 sandboxed iframe/下载；④ 安全写操作审计同事务+workspaceId；⑤ 暂不做 schema-wide workspace_id/RLS。
- 收益：跨租户/越权/路径穿越/存储 XSS 关闭；路由 100% 静态覆盖；Gitea/上传有归属。
- 风险：403/404 需核对前端；viewer 能力矩阵先定（session owner 聊天/abort 不能一刀切禁）；uploads id 改前端+迁移旧路径；Gitea 去全局 token 影响 clone；DB 测试单独脚本不进无 DB 的 `pnpm test`。
- 工作量：M。
- 迁移/验证：两 workspace/多角色失败回归 → ROUTE_POLICY+resolver+修点+`check:authz` → 迁其余路由+审计 → browser-skill viewer/member/owner + report 回归。

**P0-7【增量】终态/abort/heal finalize 状态机修复（P3 即时）**
- 证据：`agent/worker.ts` 无条件先发 `agent_run_finished completed`，再检查 abort 并 `finalizeHealRunsForSession(...,"completed")`，再发 `run_finished aborted`；忽略 `agent_settled.aborted`；Pi provider 错误不 reject（`stopReason:error/aborted`+`errorMessage`）且 `summarizeMessage` 丢弃；catch 再发终态；attempts=3 重跑整轮重复事件/副作用；每个 subagent 自轮询 DB。
- 改动：单次结果推导（aborted>requires_action>timeout/error>completed）；单次 DB 终态更新+单次 `agent_run_finished`（additive `cause`）；heal finalize 后置；共享 `AbortController`（worker 单次 DB poll→controller→createReintestSession/onDelegate→子 session.abort()）；事件捕 stopReason/errorMessage；`parseDispatch` 契约测试；**不改** `SubagentStatus` 枚举、不做 fatal/fixable 工具分类。
- 收益：消除误 completed/heal 错完成/重复终态/整轮重试。
- 风险：前端把非 completed 标 error 需加 aborted 状态与 check:dispatch 契约；父子取消链路必须通。
- 工作量：S。
- 迁移/验证：fake session（超时/abort/provider error/单终态/heal 不误完成）+ check:dispatch 四契约。

**P0-8【增量】eval 指标修复 + 写手合并 + 纯函数测试（P15 Stage1）**
- 证据：`routes/eval.ts` 无时间窗；M1 返回计数且分母均错（payload 无 truncated，仅 `usedFallback`）；M3 分子 `memory.reviewed` 无归属恒 0；M4 混乱且 `brief.gap_check` 捆 4 事件；M5 硬编码 0（精确重复 emit 前抛错）；X4 未查 session tokens；discovery 无 experiment/时间（session 无 experiment 列）；三份 writer（api 的 codegen writer 无调用）；`data.*` 未发；无前端消费。
- 改动：① writer 放 `@reintest/db`（不放无 DB 依赖的 shared），显式归属字段；删重复与死 writer；保持 best-effort；② `packages/shared/src/eval-metrics.ts` 纯函数+`EVAL_METRICS_VERSION=2`：M1→fallback 率（或补 truncated 信号）；M3→reject 决定/已归属 reviewed 或 proposed；M4→`planner_gap_declared`/`planner_run_summary`；M5→`overlapWarningCount>0` 占比；X4→codegen+subagent tokens（注明 orchestrator 缺）；M6→workspace+时间（experiment caveat）；③ `since/until`；④ 迁移手写 0033；⑤ 移除/标注 `data.*`；⑥ 单测并入 `pnpm test`；修/撤 `test:skill`。
- 收益：指标可信、可过滤、writer 单一、有离线门禁。
- 风险：保持 `EvalSummaryResponse` 兼容（只加字段）；M3/M6 experiment 需会话关联或 caveat；不为遥测做 outbox。
- 工作量：M。
- 迁移/验证：修公式+归属+时间窗+单测（零分母/事件类型/metric id 与 `EVAL_METRIC_IDS` 一致）→ 修 `memory.reviewed` 写入 → 合并 writer → 删死代码。

### P1 详情

**P1-1【增量】受监督运行时边界 + 不可信围栏 + 共享 abort（P3）**
- 证据：orchestrator `session.prompt` 无 timeout/tool 上限/token 汇总；suffix 无统一预算（project instructions/env/heal 脚本未裁）；工具结果仅两正则脱敏；subagent summary 回父无截断/围栏；Pi 1.8 自动 compaction 默认开但未显式配/未观测。核验：Pi 无 `maxOutputTokens/toolChoice/maxSteps` → tool_call gate；不写自定义 compaction/轮转；不 blanket 包 JSON（打断 `extractBriefFromResult` 的 JSON.parse）。
- 改动：复用 `BudgetTracker` 加 orchestrator generous timeout（env）+soft steer+tool/exploration 上限（wrap-up 工具含审批/项目工具）；共享 parent AbortSignal（去子 agent DB poll）；从 `message_end` 累加 usage/cost 附 `agent_run_finished`；按通道裁剪 prompt（project/env/heal 脚本片段），发 `context_trimmed`；`fenceUntrustedBlock` 保留换行/缩进、只转义闭合分隔符、按白名单（browser 文本/仓库/文档/memory body/子 summary；**排除** skill 读取与结构化平台结果）；subagent summary 回父截断+artifact；显式配 Pi compaction+`contextWindow/maxTokens`+上报事件。
- 收益：orchestrator 有界可预算；abort 及时；注入面缩小；上下文可观测。
- 风险：裁剪丢证据（保留近轮+摘要+事件）；围栏伤代码/ARIA；新状态值需同步 UI；不改技能/工具/权限。
- 工作量：M。
- 迁移/验证：PR1 terminal/budget/abort/caps → PR2 围栏（伪造闭合标签/超长/JSON 形状/ID 保持/skill_loaded 仍记）→ PR3 config/事件；fake-session 单测入 `pnpm test`。

**P1-2【增量】声明式 skills + action-scoped `save_test_code`（P4）**
- 证据：`skillsForAgentKey` 硬编码、`agents` 无 skills 列、UI 只读；`save_test_code` 仅 `agentKey==='healer'` 才落 proposed → **自定义 test-generation agent 直接写 applied 绕过提案/断言守卫**；`schema.ts` runtime 枚举含 `claude-code`；`check.ts` 有 prompt 子串契约（要保留）。核验：不做可编辑 `guards jsonb`（安全不变量不可配置）；不 blanket 要求 Planner 编辑也保断言数。
- 改动：Step0 `agents.skills` jsonb（校验目录）+回填所有 built-in（含 customized 旧行）+runtime/UI/API 读定义+bump version+修 skill 目录描述；Step1 `save_test_code` 显式持久化模式/平面（test-generation=proposal，execution/codegen=applied）由 factory/system 注入，test-generation 必落 proposed 且无条件比 applied 断言锚点/await expect；`update_test_cases` 守卫限 repair 上下文；gap gate 按声明工具集/窄字段；codegen generator 显式能力/保留 key；预算按定义解析。
- 收益：自定义专家可绑 skill；关闭直接改 applied 漏洞；减少 key 分支。
- 风险：迁移回填谨慎；不给 custom 自动授权限；保留 prompt 合同。
- 工作量：M（完整 L）。
- 迁移/验证：迁移+回填；API/UI round-trip；单测 healer/custom/codegen 三路径；browser-skill 自定义专家绑 skill 委托看 skill_loaded；check 增能力不变量+允许列表化 key-branch 门禁。

**P1-3【增量】提案期确定性 case-lint（P6 Phase0）**
- 证据：`caseStepSchema` 仅 type+description；`account-policy` 仅拦 account 语义占位符；未知占位符/字面量凭据/弱断言（"功能正常"）/写操作缺隔离/持久化缺刷新复验不查；overlap 词法 Jaccard（`mode` 未用、update 不与 proposedSoFar 比）；`suggestedData` 无消费者；`coverageWarnings` 前端不渲染。核验：不做 schema 迁移/不 bump hash/不建第二模型评审；不要求 `location`。
- 改动：纯 `case-lint.ts` 在 `submitCaseProposal` 前跑，warning-only（`CASE_LINT_MODE`）：真实占位符白名单（不加 `RUN_ID/CASE_KEY` 除非 runner 支持）+ `looksLikeSecretInput` 扫文本 + 弱断言 denylist + 写意图缺 `mutates/isolationScope` 或与 `suggestedData.destructive` 冲突 + 可选持久化提示；修 overlap update；findings 存 plan_version+`plan_proposal.lintSummary`；前端提案卡渲染。
- 收益：弱断言/未知占位符/暴露凭据在 codegen 前暴露；度量后再决定 strict。
- 风险：误报噪声（先 dry-run）；不阻断旧用例/不改 apply 闸门。
- 工作量：S/M。
- 迁移/验证：纯单测+`pnpm test`；acceptance dry-run 统计；再上 UI。

**P1-4【重构】Page Inventory MVP + grounding probe 修复（P7）**
- 证据：`grounding.ts` 最多 4 静态 URL；读 `PAGE_LOCALE` 却从不传；storage-state 失败静默匿名；cache 无淘汰；输出 20KB 文本无结构化元素/唯一 locator；`browser.ts` CDP 扁平改 DOM 快照；`verify_page_facts` 仅存在性。核验：probe 是平台常量脚本（优先于沙箱之后）；CDP 无 Playwright accessible-name → 标 `verifiedVia`；唯一键含 env+authMode+locale；Waterfall scanner 未实现；不立即删 COMMON_LABELS；crawl 后置。
- 改动：Step0：两处 probe 传 locale（源 `environment.variables.locale`/env）；auth 降级结构化 `auth_required`（verify_page_facts 不把登录页当事实）；LRU；替换 `/books|/shelves` 启发式为显式元数据（与 P0-2 authStart 对齐）。Step1：Python probe 输出结构化 JSON（交互元素/headings/候选 locator 活页 `count===1 且 el===target`；`text_form` 仅标题/可见文本提示）；`page_inventory` 表（project/env/authMode/locale/normalizedUrl 唯一，TTL/snapshotHash/source/lastSeen/error；不存值/密码/sample_data）；喂 Generator prompt（4KB）与 Planner 只读工具（catalog+catalog 工厂+check+matrix+version bump）；视为环境级派生缓存非项目记忆。Step2：browser 快照增 dialog/scroll 上下文+成功操作记录 locator（dom-verified）；write_risk 仅 lint 提示。crawl 仅在覆盖证据时 opt-in。
- 收益：生成器用活页验证 locator，降低首轮定位失败/repair；Planner 获机器可用页面/写风险；跨 case 复用；auth 降级可见。
- 风险：crawl 副作用（默认不做）；过期（TTL/confidence）；不可信内容标注；隐私；迁移手写。
- 工作量：MVP M（完整 L）。
- 迁移/验证：probe 修复单测+结构化 fixtures（modal/iframe/hero/auth 降级/locale）→ 持久化+prompt+Planner tool → 比 grounding 覆盖/G1/G2/strict-mode；`PAGE_INVENTORY_ENABLED` 开关。

**P1-5【重构】幂等 + schedule tick + 依赖失败传播 + retry/report 顺序（P11）**
- 证据：`executions.idempotency_key` 追加 `randomUUID()` 且无唯一索引/查重；`handleChain` 不因前置失败跳过依赖；agent 只把 codegen ready 入链；dependsOn 默认 `warn`；schedule tick 有全局 advisory lock 但 dispatch 与 `nextRunAt` 非事务，手动 `/run` 绕过锁；`mutates` 仅同 dispatch 串行（核验）；`verifyOnReuse` 死字段；提案关系归一/循环校验已有（勿重造）。上游 Supercheck capacity/scheduler、Waterfall lease。
- 改动：① 幂等：`executions(project_id, idempotency_key)` 部分唯一（仅调用方给 `Idempotency-Key` 时派生命名空间 key；同 key 不同 body 409；冲突返回既有 execution）；② schedule：保留全局锁 + `(schedule_id, scheduled_for)` 唯一/claim + 事务内 advance + 失败记录；③ 依赖失败传播：仅对同 execution 内**已存在且 failed/skipped 的显式 dependsOn** 标 `skipped+blocked_by_dependency`（跨 execution/未选前置仍 warn；auth 前置不阻断）；agent 侧先失败前置标 skipped 不入链；skipped 不算 pass-rate 失败；④ 资源租约/容量系统后置（先单进程有效并发上限）；⑤ retry 决策前置归 P0-5；删/实现 `verifyOnReuse`。
- 收益：依赖失败不产生级联误导；重试/双击/崩溃 tick 不重复 execution；调度可解释。
- 风险：blocking 改结果 → 默认 `warn`，UI 展示后切 block；单授权子集/rerun/heal 缺前置不阻断；租约后置。
- 工作量：M。
- 迁移/验证：单测（重复请求→一 execution、不同 body 409、并发 trigger、tick claim）；集成（A 失败→B skipped、C 通过；rerun 单 case 仍跑）；保留 `pnpm test`。

**P1-6【增量】失败时刻证据 + 最小 manifest + 报告 + orchestrator token（P16）**
- 证据：runner step-end 抓取、异常中途无快照/console/network、失败后不补步；`HealEvidence` 无截图/console（codegen 失败仅 8000 字 `failureCause`）；`artifacts.expiresAt` 未写；报告 insert-only 过期无 JUnit/JSON；orchestrator 无 tokens（X4 没查）。核验：不用 Zod（plain TS+validator）；不承诺 assertion expected/actual；`envFingerprint` 私有；不用 tar；blob report 无 auth；不做 100% 快照（`captureStatus`）；85% 帧减少是注释非常数。
- 改动：① 共享 `backend/runner/engine/playwright_evidence.py`（verify+runner：console/pageerror/requestfailed、异常 close 前抓取、脱敏/上限、`failure` NDJSON、失败后补 skipped、artifact 记录 sha256/size/expiresAt）；② 最小 evidence manifest JSON artifact（引用行/artifact id：captureStatus/steps/counts/failure 摘要/redaction）；HealEvidence/formatHealContext 增快照摘要+id（暂保 currentScript）；③ report 改 upsert/终态后写；JUnit 仅当有 CI 消费者（需 artifactKind 迁移）；④ orchestrator usage/cost 汇总入 `agent_run_finished` + 修 X4；⑤ defer 持久 usage 表/视频优化/retention。
- 收益：failed case 有失败瞬间证据与可引用 ID；不靠 stderr 猜；报告不过期；token 覆盖 orchestrator。
- 风险：截图/HTML/console PII → sink 脱敏+密码字段遮盖+测试；产物必须落可服务根（verify 现在写 `agent/data/artifacts/verify` 不服务不清理，顺手修）；Python 测试约定；不改判定。
- 工作量：M（完整 L）。
- 迁移/验证：共享 helper+事件+skipped+脱敏 fixtures（中途失败/断言失败/启动前失败）→ manifest+Healer → report upsert+orchestrator tokens；`pnpm test`+browser-skill。

**P1-7【重构】LLM provider / capability / 成本层（G）**
- 证据：4 条调用路径（Pi、`script-writer.ts` 自有 `providerBaseUrl`/硬编码 fallback/8192、legacy `run_case.py`、死 codegen）；`agent/src/env.ts` 加载即强制 `LLM_API_KEY`（无 key 本地不可用）；`pi-models.json` 单一共享且缺 `contextWindow/maxTokens/input/cost/compat`；无 preflight/doctor/context 预算/token 成本/上限/出口策略；脱敏仅两正则。上游 Hercules `llm/*`、qa-agent 纯解析、Autonoma cost collector、Supercheck 每日 token 上限。
- 改动：① 共享 provider registry（本地/keyless/auth/compat/pricing）统一 Pi+直连；删重复 env/静态配置泄漏/硬编码 fallback；effective model 进事件/UI；② capability preflight+doctor 缓存（tool calling/forced tool_choice/json_schema/vision canary/context/maxOutput/server version），按 `(baseUrl digest, model, serverVersion, probeVersion)` 原子+锁写；填 Pi 元数据；替换 path-keyed 共享 `pi-models.json`；③ context 预算拟合+structured schema/schema-in-prompt fallback+一次修复 turn+length 处理；④ prompt/schema/skill 版本化 cache key（脚本复用加 generation fingerprint）；⑤ token/cost 账本（先事件字段后表）+ 可配置上限；⑥ `local/hybrid-text/hybrid/allow` 出口+local_hosts+本地不代理+宽脱敏。
- 收益：本地/异构模型可跑可诊断；prompt 变更不静默复用旧脚本；token/成本可归属；出口可控；`LLM fetch failed`/截断变有类型降级。
- 风险：不引入多网关拓扑/全局单例；模型校验默认提示非硬阻断；telemetry 默认关；先做 P0（单解析+keyless+归属+删 fallback）。
- 工作量：M/L。
- 迁移/验证：单测 resolution/keyless/attribution/usage；doctor 报告；不支持能力 fixture 降级；超长裁剪/拆分；无效 JSON 仅一次修复；prompt 版本变更不命中；`egress=local` 阻断；脱敏零泄漏。

**P1-8【重构】运行时浏览器弹性共享层 + Pi browser tool 升级（G）**
- 证据：`browser.ts` 改 DOM（`data-brp-ref`）、`el.click()`/value setter、固定 sleep、无帧/shadow/modal/dialog/scroll、单 tab、错误不带快照；verify 不处理 dialog/popup/frame；runner 无 failure-moment/dispatched 守卫，整案重试重复副作用；无字段事实/提交后复验；Healer 无字段/对话框事实。上游 Hercules `walker.js`/`act/browser.py`/`step_graph.py`、qa-agent `withSnapshot`/`waitForDOMStabilization`/`TabManager`、Autonoma dialog/active-page/loop。
- 改动：共享 Python 运行时层（verify/runner/grounding，无模型）：quiet-DOM+导航/XHR 等待；dialog recorder/policy（alert 接受；confirm/prompt/beforeunload 默认 dismiss 除非 anchor 声明预期确认；记消息）；页签跟踪；field facts（读回/aria-invalid/error/maxlength/secret 分类，值不输出）；**dispatch-safe 包装**（解析 call log：未 dispatch 可重试一次；已 dispatch 永不重复；仅 fill 幂等重填）；有界 target resolution（唯一匹配+记 via）；结构化失败事件（dialog/popup/frame/field/loop）；loop 信号；secret guard；失败异常路径快照。skill/template/validator 增 dialog 声明/新 tab/iframe/shadow/expectedRejection 元数据（不得削弱断言）；Healer 只拿字段/对话框事实做语义提议（用户确认）；Pi browser tool 升级（CDP `Input.dispatch*`、非变更快照、frames/shadow/modal/scroll、真实输入/读回、错误附新快照、dialog/tabs）。
- 收益：弹窗/帧/多标签/隐藏字段假失败与重复副作用显著降；证据接近 verify；Healer 有事实。
- 风险：monkeypatch 版本敏感（fixture+fallback）；dialog 策略保守；不改“不削弱断言/审批门”；先共享层后 browser tool。
- 工作量：M/L。
- 迁移/验证：fixture 页（modal/iframe/hero/confirm/隐藏 checkbox/多 tab）+无 finally 脚本；断言已 dispatch 不重复、loop 停止、secret 不落证据；`pnpm test`+smoke。

**P1-9【增量】Web 质量面（a11y/layout/visual + verified fix）（G）**
- 证据：仅 `ui-review-checklist` 文本清单；`runSettings.device` 只是 3 视口（verify 硬编码 1440×900 且忽略）。上游 Hercules `quality/*`（apply→recheck→undo、report-only、首次视觉 unverified）。
- 改动：捆绑 axe-core+对比度/名称/目标尺寸/键盘+布局视口（375/768/1280）+视觉基线（PNG+样式+mask，首次→pending/unverified，接受是显式用户操作）；稳定 finding id；`quality_findings/quality_fixes/visual_baselines` 表；同 Playwright 会话/同 case 超时内完成；fix suggestion 必须 apply→recheck→undo，绝不自动改源码；默认 report-only，`fail_on` 阻断；证据入 `get_test_case_result`/Heal；分类为 UI/产品缺陷非 test_fragility；`device` 仅称“响应式视口”。
- 收益：Web 回归多一维确定性门禁，发现 a11y/布局/视觉回归；不增队列/网络面。
- 风险：axe 注入；首次基线 unverified 语义；不宣称 native mobile。
- 工作量：M。
- 迁移/验证：已知 violation/裁剪夹具（首次 unverified、fix verified 需复测、基线接受）；`pnpm test`+UI smoke。

**P1-10【增量】小型确定性 eval fixtures（P15 Stage2）**
- 证据：无行为/评测门禁；`test:skill` 缺失 fixture；acceptance 无 expected/fail_step/负向/独立 oracle。核验：先跑纯函数（heal_classify、script_contract）不花 LLM/浏览器；先有共享校验器；LLM judge 不做主门禁；无 CI 文件需并入 `pnpm test`。
- 改动：fixture 目录（input+expected，人写期望只增不改，缺证据 skip 非 pass）；`heal_classify`（全部 `classifyFailedCase` 分支含 retried flaky）；`script_contract`（规则 ID+负向）；`pnpm test:eval` 并入 `pnpm test`；报告记 gitSha/model/prompt/skill/validator 版本；`eval_codegen_runs` 记 prompt/skill hash。
- 收益：提示词/校验器改动离线回归；负向 false-pass 可度量。
- 风险：fixture 腐化；样本少先不做统计显著；不放 live 站。
- 工作量：M。
- 迁移/验证：真实 generated_code/失败行 capture；建基线后 PR 必过。

**P1-11【增量】项目级 scoped API key + CI 只读运行入口（P20 Phase1-2）**
- 证据：`loadApiKeyContext` 返回创建者完整角色（无 scopes/project 列）；`repo_connections` 未用；已有 run 入口可复用。核验：无统一账本；`request_heal` 已移除；`user_id` 已是 owner；`project_id` 用 CASCADE/撤销不能 `SET NULL`；依赖 P0-6 集中授权；MCP/webhooks 后置。
- 改动：`api_keys` 加 nullable `project_id/scopes/kind/legacy`；`AuthContext` 加 principal；`read/run/propose/admin` ∩ membership；project-bound key 不能访问他项目/workspace 设置/private session；API+设置页创建项目级 key（legacy 兼容与轮换提示）；POST run 走 `dispatchExecution`+`Idempotency-Key` 返回 executionId/状态 URL；不加入站 HMAC；tests 同 key 重复只建一个、scope×role、project 不匹配。
- 收益：CI/agent 最小权限可撤销可审计凭据；重试不重复运行。
- 风险：旧 key 兼容期；别放未集中授权路由；不改 JWT。
- 工作量：M。
- 迁移/验证：迁移+authz 矩阵+设置页浏览器验证；**先** P0-6/P1-5。

### P2 详情（按指标/需求触发）

**P2-1【增量】测试数据契约 Phase1 子集（P8）**：证据：仅固定占位符；`suggestedData` 仅展示；verify 无 `TEST_RUN_ID`、无清理登记；`input_spec` 死列。核验：OTP/注册新用户与单账号边界冲突；secret 仅 username/password；`update_environment` 不走审批；通用清理任意应用不可行。改动：占位符图 lint+统一 `TEST_RUN_ID/TEST_CASE_KEY/TEST_PREFIX`（verify/runner 同源、按 attempt 唯一）+`suggestedData` 警告+opt-in 精确 ID 清理清单事件（不参与 verdict）；结构化 testData/secretRef 扩种、teardown webhook、MailProvider 留到明确决策后。风险：清理误删（精确 ID、默认关）、token retry/repair 生命周期。工作量 M。验证：env 一致/占位符/清理演练单测+mock provider（若后做）。

**P2-2【增量】API + 只读 SQL 声明式步骤（G）**：问题：schema/runner/证据全 Playwright 化；步骤仅 type/description。改动：`test_case_steps.payload jsonb`（api 调用/期望、sql 只读 SELECT/WITH+静态拒 DML/DDL+timeout/行数上限）；case `runtime` 路由绕过 codegen；新 `execution.service` 队列/适配器（同 NDJSON + `assertion` 事件）；payload 纳入语义哈希（条件迁移）；secret 泛化需单独设计；read-only 不标 mutates；safe origin/字节上限/不重定向；`http.json/sql.json/checks.json`+`result_assertions`；Planner/Healer 结构化步骤+只读探测工具。收益：E2E 外确定性地测 API/数据契约、不靠脆弱生成脚本。风险：hash 迁移、DB 凭据/出口、队列隔离。工作量 L。验证：失败状态/JSONPath/拒 DELETE/密钥不落事件/负向 fixtures + SQL 静态拒绝不连接。

**P2-3【增量】FlowTrace + recorder server + explore MVP + seeded bench（G）**：核验：Supercheck 录制器是大 fork 安全面重；Hercules explore 4k 行；单账号不支持 accounts 隔离；judged oracle 噪声。先做共享 `FlowTrace` schema；recorder 先**server 端**（上传脱敏 trace→编译 `RecordingBrief`+草案 NL 用例/断言+locator 证据→Planner 提案→正常 apply+生成器，不直接写脚本；需显式用户断言、1:1 断言步骤/锚点、per-assertion 守卫、语义 locator 唯一、fresh context 定位复验、mutation tests；不存 cookie/密码）；extension 后置（专用 recorder token、origin allowlist/sender 绑定、可选 host 权限）。现在先做：`browser` tool/grounding 请求级 ScopeGuard（host/deny_paths/DELETE/logout/forbidden/rate）+确定性 oracle+baseline+seeded-bug bench；explore MVP 作为独立 coordinator/worker（非 Pi subagent），默认只读/显式可写、写串行、拒登出/跨域写、生产 host 确认、teardown 或禁写、新上下文 3 次回放≥2、最小化、signature ledger、审计 triage；findings 独立于 executions/heal，修复验证后经 Planner/apply 升回归；已知 bug/regression 生命周期后置。工作量 L。验证：seeded-bug bench recall/precision/clean false findings；recorder mutation tests；ScopeGuard fixtures。

**P2-4【增量】持久执行进阶（G + P11/P16 余项）**：问题：无 attempt/租约/fencing（仅 agent_sessions 有未用 lease 列）；runner 无 stale sweep（dashboard 只 10 分钟隐藏）；终态计数无状态守卫（cancelled 仍执行/加 completedCount）；`job_outbox` claim 无 owner/lease、stale delivering 恢复窗口 ~1h；无进程组/browser pid 追踪；无 step 恢复（重试清空）；schedule 无 repair sweep；SSE 每客户端 1s/800ms 轮询重 SQL。改动：`run_attempts`+fencing token+条件终态写+独立 abort request+超时/取消/孤儿清理；stale sweep（先 BullMQ/容器活性，CAS 标 interrupted；模糊副作用转人工不重放）；runner detached+记录 pid/pgid/browser 身份、`result_steps` 唯一约束；codegen per-case 检查点与预算；agent 单自动 attempt + session 文件早写 + 截断/中断事件；execution_events 持久 seq + LISTEN/NOTIFY 或 Redis hub 替换轮询；schedule repair sweep+幂等 tick；`job_outbox` owner/lease 恢复窗口。核验：不做 Temporal；不先上容量预留/租约系统。工作量 L。验证：kill/崩溃/重复投递/cancel-vs-finalize 测试、SSE 回放游标、schedule crash tick。

**P2-5【增量】eval 扩展（P15 Stage3）**：独立本地 fixture 页+手写 Playwright oracle、expected fail_step、负向 false-pass/弱断言、`--repeat` flake、p50/p95/tokens/cost；acceptance manifest 限 1-3 稳定本地 fixtures（不对 22 个内网数据集）；`test:eval:runner` 在 runner 镜像/单独命令，不进默认离线门。工作量 L。验证：fixture oracle 自校验；负向 false-pass 计数。

**P2-6【增量】LLM usage ledger / 视频优化 / retention（P16b/c）**：先评估是否仍需表（token 已进事件/eval）；若需要 `llm_usage` 字段（stage/agent/model/tokens×6/cost_micros/cost_source/duration/prompt hash）且成本可配置价表；视频 dead-time 优化仅当有视频消费者（当前无，纯存储/可选命令+UI mime）；`artifacts.expiresAt`+清理任务需根目录收敛、不删被 manifest/report 引用、默认关闭。工作量 M。验证：清理幂等/不删引用/active；视频 fallback。

**P2-7【增量】只读 MCP + repo_connections + webhooks（P20 余项）**：MCP 默认关、项目绑定 scoped key/PAT、read-only 先做（get_context/list_cases/get_case/list_runs/get_run/read_memory）；不进 session 私有/raw secret/apply/write/bash；每调用 live 角色校验、UNTRUSTED、无参数审计；`propose_*` 需先有可见审批入口（可先建 owner session 走现有 plan_proposal，或等审批只读聚合）；不复活 `request_heal`/`propose_memory`。webhooks 仅在有真实消费者时：`webhook_endpoints/deliveries` 唯一 event+endpoint、HMAC 带时间戳/防重放、DNS pin 私网封禁、不跟随重定向、重试退避；发射覆盖所有终态路径（initial terminal/入队失败/runner 终态）。repo_connections 路由+加密+同步 agent clone+去全局 token 默认。工作量 L。验证：SSRF/HMAC/重放/重复投递/MCP 越权。

**P2-8【重构】审批/计划余项（P2/P18 余项）**：只读聚合视图 `GET /projects/:id/approvals`（union pending_actions/plan_versions proposed/project_context proposed/heal awaiting，按 kind 鉴权，**不拥有状态**）+ append-only approval_events（同事务写，可作审计）；pending_actions `expiresAt` 需产品决策（过期→明确 `pending_result` 让模型恢复，否则删死列）；question 支持 reject/cancel；版本保留只清无引用 archived；不做统一 `agent_proposals` 表/不迁 pending/secret/memory。工作量 M。验证：聚合权限矩阵/过期恢复/并发决定测试。

**P2-9【增量】数据治理余项（P17 余项）**：定向加 `workspace_id`（executions/test_list_items/artifacts/uploads 等）并审计查询；RLS 需全进程事务上下文，仅评估不默认；审计安全写事务化；迁移基线（0032 提交/回滚决定、snapshot/journal 修复、手写 0033+）；删除可见性 helper+spec；queue/schema 生产消费 parity 测试。工作量 M/L。验证：迁移回填/idempotent、跨版本队列兼容。

**P2-10【重构】结构化用例契约 Phase2 + rubric/语义去重（P6 余项）**：仅在 warning lint 度量证明有必要时：可选 `expected`/`testData` 字段+确定性渲染+单源真相（不与 description 双写冲突）；明确 wire 到 script-writer/anchor/healer/UI/YAML 全路径；hash 条件兼容不整批失效；Evidence Brief coverage 稳定 area id 后做可选 LLM 覆盖/4 维 rubric（fail-open、非唯一阻断、用户 apply 仍是唯一闸门）；语义去重仅词法 near-miss advisory。工作量 L。验证：dry-run 指标（lint/coverage gap/重复提案/首验通过）后再 strict。

**P2-11【增量】CLI / bootstrap / repo-driven test-generation / PR 预览生命周期**：薄 CLI（`discover`/`run --json`/`agent install` 写 OWNED 指针块/skills）用 scoped key；repo/需求驱动 test-generation（Waterfall 需求→模块→盘点、Autonoma planner KB/风险驱动/rubric）；PR 预览环境与分支 issue ledger 与当前 product 无对应（明确不做或单独立项）；前端事件契约判别联合/schema 测试、RunPanel 刷新/陈旧卡、ProjectPage 合理性（与 P0/P1 配套）；i18n 无关生成启发式；迁移/队列 parity 工具。工作量 M/L。验证：CLI 只读/装 SKILL/onboard JSON；contract tests。

---

## 5. 不建议采纳 / 已否决的想法

| 已否决/不采纳 | 理由（证据/约束） |
|---|---|
| 推翻重写为视觉 agent/截图驱动（Autonoma/Hercules 执行形态） | 牺牲确定性、成本、可导出与审批；Reintest 的编译脚本+语义哈希已是领先面（Autonoma 440 测试 $157；Hercules 依赖模型） |
| Gherkin 替换 NL 用例模型 | Hercules Gherkin 仅单场景、无 Scenario Outline/数据表；与中文对话与关系元数据冲突 |
| 一次性统一 `agent_proposals` 审批账本覆盖 pending/plan/heal/memory | 四种 scope/生命周期语义不同（session 一会话一卡 vs project 合并 vs heal 一活跃）；会重现双状态权威漂移；pending CAS+幂等已工作；先做只读聚合+approval_events |
| Autonoma 式无审批自动写入/promote/自动 revert 用户已应用 plan | 直接违背 Reintest 确认闸门；revert 仅限未应用执行平面产物或回滚提案；不自动 withhold 最终提案 |
| 10 分钟 TTL 作为审批默认过期 | SRE 动作安全策略不适用数天审阅；过期需定义 `pending_result` 恢复语义，否则破坏会话 |
| 可编辑 `guards jsonb` / 把断言保持、proposal 目标做成用户可关配置 | 安全不变量不能被配置关掉 |
| 硬性用例数预算上限/按页裁剪（Autonoma budget） | 与现有“不要 8–12 条上限”冲突；预算仅可作显式用户覆盖下限 |
| 全量强制结构化 schema + 立即 `TEST_CASE_HASH_VERSION=2` | 全量失效脚本/验证缓存且当前 0032 未提交；需 warning lint→可选字段→条件 hash |
| 要求 `location` 必填（Autonoma 视觉概念） | 与 Playwright 语义 locator 契约冲突 |
| 在 runner/verify 里调用 LLM（AI waitUntil、模型裁决、语义 judge、CUA 默认） | 执行平面确定性契约；模型裁决只可选择性用于显式 semantic 断言且不覆盖确定性结果 |
| Native mobile/Appium、视频断言作 pass/fail 门、nuclei 全量扫描默认 | 需设备池/新 worker/artifact 生命周期/新交互模型；视频非确定/上传隐私；扫描法律/网络风险；当下明确 Web-only 并称 device=视口 |
| 完整迁移 K8s+gVisor+NetworkPolicy、Temporal、新工作流引擎、新 Redis 租约+心跳容量系统 | 部署/运维/复杂度远超当前规模；Docker 硬化先做；容量/租约待测量 |
| K8s egress-wait 直接搬到 Docker | Docker 非异步 NetworkPolicy；需内网+代理；egress 后置可选 |
| qa-agent `secure-script-runner` AST 解释器当安全边界、playwright-crx 整 fork | 2,520 行窄 DSL 高维护且不替代沙箱；fork 安全面/许可/版本成本高 |
| Waterfall 明文凭据 seed、宿主 shell setup、进程内锁、单一 `state_json` | 已知安全/扩展性缺陷，只借其 CAS/verified gate/lease 原则 |
| Supercheck 仅名目 testType 共用 runner、MCP 提案直写、`isSelfHosted` 绕过准入 | “名字多引擎少”；MCP 只能只读+提案；自托管绕过不能复制 |
| 复制 AGPL/BUSL/FSL 源码 | 许可约束，只重实现模式 |
| schema-wide `workspace_id` + PostgreSQL RLS 一刀切、审计 outbox 重造 | 连接池/原始 SQL/advisory lock 多进程需全上下文；先定向列+scoped helper；复用现有 job_outbox 语义 |
| 重新暴露 `request_heal` / 给外部 `propose_memory` | 已从工具目录移除并被 check 禁止；memory propose 仅 healer；外部入口应走现有 heal/上下文 review |
| 自动删除/重写评审循环、以 LLM judge 为默认阻断门 | 用户 apply 是唯一确认闸门；评测先确定性后 judge |
| 在 `pnpm test` 里做 DB 集成测试 | 当前无 DB 依赖；拆静态/纯函数进 `pnpm test`，DB 进独立 `check:authz-runtime`/integration |
| 对每类历史缺陷都加新枚举（`unverified`/`budget_exceeded`/`provider_error`） | 与现有 status/前端/验收/看板耦合；优先 `failureClass`+additive `cause`+安全值 |
| 把 `mutates` 跨 execution 租约/容量预留作为首个修复 | 同 dispatch 已串行；租约锁不了未声明资源；先幂等+依赖传播+单进程上限 |

---

## 6. 明确保留项（不要动）

1. **双 Agent 平面与权限边界**：`test-generation` / `execution` 每 system 唯一 orchestrator（唯一索引）；`resolveAvailableAgents` 同 system 动态发现；`MAX_DELEGATION_DEPTH=1`；`EXECUTION_FORBIDDEN_TOOLS` 运行时硬过滤；`list_agents`/`run_specialist` 自动注入不进目录。
2. **审批闸门不变量**：`pending_actions` 一会话一 `proposed` 部分唯一索引 + 事务插入 + `(session_id, tool_call_id)` 唯一 + `pending_result` 恢复协议；`request_secret` 密码只走安全卡、AES-GCM 落库、不进对话/事件/工具参数/模型上下文；`AskUserQuestion` 环境/密钥守卫；`create_project` 确认卡。
3. **用例为源真相 + 变更即提案**：`create_test_cases/update_test_cases` 仅写 `plan_versions.status='proposed'` 并经用户 apply/reject；`caseSemanticHash` 复用契约（`TEST_CASE_HASH_VERSION` 改动需单独迁移）；原始语义（title/description/steps）是编译源。
4. **独立 Playwright Python 脚本契约**：`async def run_test()`+`asyncio.run`、每步一个连续 `# @@ts-step` 锚点、assertion 锚点有 awaited `expect()`、禁 `wait_for_timeout/networkidle/sleep/sync_api/pytest/.or_()`/XPath、`BASE_URL/TEST_USERNAME/TEST_PASSWORD/STORAGE_STATE` env 契约、`finally` 清理；不换成 Gherkin/视觉脚本。
5. **确定性执行与判定**：脚本 runner 产出 verdict，模型散文永不作为 pass/fail；失败预分类在 `packages/shared/src/heal.ts` 确定性完成（只修 bug 与补生产者，不交给模型）。
6. **Heal 状态机与预算**：`heal_runs` 状态集/check 约束、`heal_runs_one_active_uq`、`budgetKey` 作用域、`HEAL_MAX_ROUNDS`、`awaiting_approval → verifying` 与验证执行闭环、Healer 必须先 `update_test_cases` 再 `save_test_code`、不得改 `caseKey`/意图/削弱断言。
7. **项目记忆治理**：`project_context` active-only 注入、L0 ~800 token 索引确定性降级、`list/read_project_memory` 按需、`guardMemoryWrite`（secret/指令/重复/配额）、healer 仅 propose、append-only 写入事件、active/proposed 唯一索引。
8. **会话与隐私**：`agent_sessions.user_id` 创建者私有（transcript、`session_events`、`pending_actions`、探索截图）；`check-session-acl` 静态+DB 断言；`session_events` 每 session 单调 seq 与 `Last-Event-ID` 重放。
9. **队列与持久投递**：`job_outbox` 同事务写入 + BullMQ 确定性 job id + relay 重试；runner case `epoch` CAS；advisory lock 序列化；不换 Temporal。
10. **技能懒加载与真实读取**：Pi `additionalSkillPaths`；`skill_loaded` 仅真实读 `SKILL.md` 后记录；skill/check 文本约束（不含角色名/平台工具名）。
11. **安全假设与检查门**：`pnpm -r typecheck`、`check:agents`、`check:dispatch`、`pnpm test` 必过；AGENTS.md 为不变量源；新增内置 soul/工具/skill 改 `DEFAULT_AGENTS_VERSION`；新工具必须入 `AGENT_TOOL_CATALOG`+工厂；迁移按现有手写 SQL+journal（snapshots 止于 0023，0032 未提交需先处理）。
12. **已在 Reintest 成立的正面差异**：Evidence Brief 校验/交接、planner gap gate、overlap 阻断、account 边界、semantic hash 复用、secret-by-name、side 隔离——不要在引入外部模式时削弱或重建。

---

## 7. 分阶段路线图与决策门

> 前提：先处理工作树卫生：决定 `0032_script_validation_state.sql` 是否提交（或回滚），此后所有迁移手写 `0033+` 并更新 journal；不要对 stale snapshot 跑 `db:generate`。同时补一个最小 `backend/agent` 测试入口（`tsx --test`/node:test）并接入根 `pnpm test`。

### Phase 0 — 0–2 周：止血与诚实性（P0-6/7/8、P0-2 Stage0、P0-4 Phase A、P0-5 Phase1、P0-1 Track A、P13A、P15 Stage2 起步）
- **交付**：① REST 授权默认拒绝+修 rerun/list item/uploads/artifact/Gitea 门控（P0-6 前半）；② crypto v2+唯一约束+upsert（P0-1 Track A）；③ 单一脚本契约+移除削弱改写+脚本状态复制+指纹+`reuse_only` 门禁+删死 codegen（P0-2 Stage0）；④ plan 版本不可变+唯一 applied+CAS+来源 FK+脚本状态保留+前端陈旧卡/YAML 删除（P0-4 Phase A）；⑤ heal 证据钉住 `executions.planVersionId`+真实 retried+重试/报告顺序+`applied_unverified`+删 GET 写（P0-5）；⑥ 终态/abort/heal finalize 修复（P0-7）；⑦ eval 指标/归属/时间窗/单 writer/纯单测（P0-8）；⑧ 断言 grounding 静态守卫+Healer 结构比较先 warn（P13A）。
- **验证门 G0**：① 双 workspace/多角色回归全绿，`check:authz` 静态覆盖 100%；② 负向 fixture（exit 0 无断言、弱断言、隐藏 checkbox/弱化 matcher、Healer 弱化）false-pass = 0 或进入 warn 告警清单；③ 提案/编辑/apply 并发与缓存保留测试通过；④ `pnpm -r typecheck/check:agents/check:dispatch/test` + `test:integration` 通过；⑤ 任何 P0 修复均带单测/集成测试，无新迁移漂移。
- **决策点 D0**：若 P0 后仍存在不可接受的假通过/误分类（负向 fixture 仍非 0）→ 进入 `是否重构底层` 评估（见 D1 标准）；否则继续 Phase 1。

### Phase 1 — 2 周–2 月：结构与安全加固（P0-1 Track B、P1-1/2/3/4/5/6/7/8/9/10/11、P0-3 P13B）
- **交付**：① 逐 case Docker 沙箱（verify→runner，隔离失败单独分类、aring 并发上限、host fallback 显式）；② 受监督运行时+围栏+共享 abort+context 裁剪（P1-1）；③ skills 列+action-scoped save_test_code（P1-2）；④ case-lint warning（P1-3）；⑤ Page Inventory MVP+probe 修复（P1-4）；⑥ 幂等/唯一索引/schedule claim/依赖失败传播（P1-5）；⑦ 失败时刻证据+最小 manifest+报告 upsert+orchestrator token（P1-6）；⑧ LLM provider registry/keyless/doctor 起步（P1-7 前段）；⑨ 运行时浏览器弹性共享层（P1-8 前段）；⑩ Web 质量面 MVP（P1-9）；⑪ eval fixtures 门禁（P1-10）；⑫ scoped key+CI 运行（P1-11，依赖 G0）；⑬ 断言账本/无断言执行不算通过 P13B（warn→strict）。
- **验证门 G1**：① 沙箱恶意脚本矩阵全过（宿主/跨 case/DB/Redis/非授权域名拒绝、无孤儿、证据无密码、symlink 逃逸拒绝）；② 失败证据完整性（failed case 有 manifest；`captureStatus` 明确；Healer 证据含快照摘要/ID）；③ 负向 false-pass=0（严格模式）；④ 运行时弹性 fixtures（已 dispatch 不重复、dialog/popup/frame/field、无 finally）；⑤ eval 基线（heal 分类混淆矩阵、G1 首验通过、G2 repair rounds、G3 复用率、token/延迟、负向 false-pass）；⑥ `pnpm test` 含新单测+e2e 冒烟；⑦ 真实 browser-skill 走完 discovery→planner→apply→codegen→runner→heal→approval→验证。
- **决策点 D1（是否重构底层）**：默认**不重构**。若出现以下任一/组合才触发**执行平面局部重写**评估：
  1. P13 严格断言与 P0-2 去改写后负向 false-pass 仍显著（> 0 在核心负向集）或误分类率不降；
  2. 沙箱在目标部署（自托管/内网）无法落地或绕过（Docker 不可用、内网目标无法 allowlist）；
  3. 产品明确要求 API/SQL/安全/原生移动**作为一等运行时**（则启动 P2-2 的 typed payload+runtime 分队列重写，而非在 Playwright 脚本中硬塞）；
  4. runner/codegen 的契约修补复发率或单次修复成本超阈值（如连续两月每 sprint 都要改 6 处契约/分类）。
  触发后重写范围**仅限执行平面**（typed step payload + runtime/queue 路由），**绝不重写**审批闸门、test-generation 平面、项目记忆、Pi runtime 服务/委托语义。

### Phase 2 — 1 季度及以后：平台化与扩展面
- **交付**：P2-1 测试数据契约子集；P2-2 API/只读 SQL；P2-3 FlowTrace/recorder server/explore MVP/seeded bench；P2-4 持久执行进阶（attempts/fencing/sweeper/事件 hub/scheduler repair）；P2-5 eval 扩展（独立 oracle/负向/acceptance manifest）；P2-6 usage ledger/视频/retention（按需）；P2-7 只读 MCP/repo_connections/webhooks（有真实消费者）；P2-8 审批只读聚合/pending 过期（产品决策）；P2-9 数据治理余项；P2-10 结构化契约/rubric（仅度量支持）；P2-11 CLI/bootstrap 等。
- **验证门 G2**：每条外部面有 scoped 权限/审计/限流/SSRF/重放测试；DB 集成套件（双租户、并发写、RLS 如启用）；bench 纳入 CI；新运行时（API/SQL）负向 false-pass=0 且不在 web 默认路径；评审确认 AGENTS.md 与迁移基线同步；每季度复评 D1。

### 成功指标（横跨阶段）
- 负向 fixture false-pass = 0；断言出处覆盖率（grounded/asserted 占比）可度量；`likely_flaky` 路由可达且 flaky 率报告；未变脚本提案后验证缓存保留率 ↑、重复 verify 次数 ↓；heal 分类混淆矩阵与 rounds-to-fix 改善；失败 case 证据完整率（带 captureStatus）；沙箱逃逸/跨租户/路径穿越测试 0 失败；路由静态策略覆盖 100%；LLM token 归属覆盖 orchestrator+subagent+codegen；eval 指标可复算且有测试。

---

## 8. 待确认问题

1. **产品边界**：是否长期只做 Web E2E？若是，请把 API/SQL/质量/原生移动/视频断言明确写入非目标（`device: mobile` 改名视口）；若要做 API/SQL/质量，需确认 P2-2/P1-9 的优先级与运行时隔离投入。
2. **单账号边界**：是否严格保持？这决定 exploration 写操作/可写会话、测试数据隔离、OTP（密码重置/魔法链接可，注册新账号不行）以及 teardown 方案。
3. **审批体验**：`pending_actions` 是否需要过期/TTL？若要，过期后如何让暂停的模型恢复（`pending_result` 约定）？plan 审阅是否永不自动过期？`update_environment` 直接写 vs AGENTS.md“写操作走 pending_actions”的规则不一致，是否要专门确认卡？
4. **部署前提**：runner 是否允许依赖 Docker/socket-proxy（自托管与 macOS 本地如何）？是否接受生产 `RUNNER_ISOLATION=required`、开发显式 `host`？egress allowlist 是否要做（内网/OAuth/CDN/WebSocket 白名单谁维护）？
5. **模型与出口策略**：默认 `LLM_EGRESS_POLICY` 是 local 还是 hybrid-text/hybrid？本地 keyless 模型是否为正式支持场景（需允许无 `LLM_API_KEY`）？telemetry 是否引入（默认关）？
6. **codegen 运行时**：是否接受先做单次调用契约统一、把 Pi 会话版 adapter 作为 benchmark 门控实验？若 benchmark 不能显著胜出，是否接受保留单次调用路径？
7. **统一审批/版本**：是否同意继续保留 `pending_actions`/`plan_versions`/`project_context`/`heal_runs` 各自为权威，仅加只读聚合+审计事件（不做统一账本）？两条人工编辑路由（`/plan/edits` 与 `/test-cases`）统一为“新版本+立即应用”是否可接受（前端需刷新 versionId）？
8. **迁移基线**：`0032_script_validation_state.sql` 未提交与快照停 0023 如何处理（提交并补 snapshot 还是回滚重做）？是否需要数据迁移窗口/兼容期？
9. **许可与复用**：团队是否确认对 BUSL/AGPL/FSL 项目只做模式重实现，不拷贝源码（尤其 Supercheck eval/fence、Autonoma agent-core/cost、qa-agent AST 解释器）？
10. **录制器/探索模式是否在路线图**：若在，排期与投入（先 server 编译/FlowTrace/确定性 oracle/seeded bench，还是直接做扩展/完整 explore）？若不在，只需采纳 ScopeGuard 与确定性 oracle 到现有 browser/grounding。
11. **数据治理**：是否需要 schema-wide `workspace_id` 与 RLS（当前连接池/原始 SQL 多进程）？API key scope 收紧是否存在存量自动化依赖需兼容期？
12. **旧路径**：`backend/runner/engine/run_case.py`（legacy 自然语言引擎）与 `backend/api/src/codegen.ts` 是否可以删除？`test:skill` 是修复还是由新 eval harness 取代？
13. **评测门禁运行环境**：是否接受为 PR 门禁提供 Postgres/Redis（DB 集成测试）与 Python Playwright（runner fixtures），还是只把纯函数/静态检查放在无依赖门禁、集成测试放夜间/发布前？
14. **Explore findings 生命周期**：若做探索，是否接受“仅验证修复后经 Planner/apply 升回归用例”的 Phase 1 方案（不先在 test_cases 增加 known_bug/regression 状态）？judged-only finding 是否永不阻断 CI？

---

**最终建议一句话**：保留 Reintest 的审批闸门、双平面、NL 用例为源真相、独立可导出脚本、确定性执行与确定性失败分类；在 2 周内完成安全/断言/版本/证据/eval 的止血；在 1–2 个月内把脚本执行迁入硬化逐 case 容器、收口脚本与断言契约、补齐失败证据与运行时弹性；只有在负向 false-pass 仍不可接受或产品明确需要非 Web 一等运行时时，才局部重写执行平面——永远不要重写回“无审批的视觉 agent”。