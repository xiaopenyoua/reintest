# 测试生成 / 修复验收方案（2026-12-30 架构升级后）

## 1. 时间基线：17 分钟

“17 分钟”来自竞品录屏逐帧逆向（`docs/optimization/test-generation-plane-competitor-baseline.md:124`：录屏 `录屏2026-12-23-生成用例.mov` 约 17 分钟，产出 11 条用例）。仓库此前**没有**任何 17 分钟阈值定义；历史单 Agent 耗时（84–185.6 min、90–159.5 min、94m26s、122.7 min）均属不可接受耗时，**全部废弃，不作为基线**。

- 主口径：T0 = 会话收到用户消息（`session_events.user_message.created_at`）→ T1 = 最终 `plan_proposal` 就绪（被 apply 的 plan 版本对应提案事件/`plan_versions.created_at`，分批提交取最后一批；同时记录首批时间）。**目标：中位 ≤ 17 分钟，且 ≥ M/N 轮 ≤ 17 分钟（见稳定性）**。
- 次口径：`user_message` → plan applied（不含执行）；执行与 heal 另行计时。
- 必须包含：队列等待、Codex 线程/子线程、浏览器冷启动、探索、探测、清理、理解闸门、起草、审计。人工卡片应答延迟单列（自动验收脚本应答时间固定）。
- 吞吐参考：≥55 条 / 17 min ≈ 194 cases/h（竞品 11 条 / 17 min ≈ 38.8 cases/h 的 5 倍）。

## 2. 数据集（沿用三套正交原型）

| 数据集 | 特征 | 角色/输入 | 目标 |
|---|---|---|---|
| BookStack | 内网、登录、CRUD/版本/权限、有文档+源码仓、本地 MySQL 可独立复核清理 | admin（数据集账号） | ≥55 条（5×11），cleanup verified，质量 v4 ≥80（目标 A+ ≥90） |
| Invoicing（react.invoicing.co/demo） | 公网、免登录、金额计算/折扣/税/部分支付/状态流转/跨实体 | 单默认角色 | ≥55 条，cleanup 因无 Purge 如实 blocked（须有说明与独立复核） |
| ReinPlan | 内网、登录、无公开 docs、PRD+仓库、多角色权限 | admin + member 两角色（凭据由用户提供，只走安全凭据/环境变量，不写文档/事件/仓库）；范围：估算/收集/工作流模块，不测发布 | ≥55 条，admin/member 均有证据与用例，含 ≥1 条权限差异场景，cleanup verified |

- 22 项目全集仅作回归 smoke，不纳入 17min/稳定性统计；建议另选 1 个未调优 held-out 站点做泛化抽检。
- 历史 R8 结果（`acceptance-20261229/summary.md`）只可沿用“质量形态/契约”参考，不能沿用其“首轮少量 + 同项目续跑”方式，也不沿用其耗时。

## 3. 五维验收指标

| 维度 | 指标（可复核来源） |
|---|---|
| 提量 | 三套均 ≥55 条且 ≥5×；无近似重复/拆碎（工具校验 + 审计）；每个 core 实体 ≥2 个独立场景；完整 E2E 事务；`test_cases` 行数 = `test_design_state.cases` = `.reintest/test-cases/*.md` = 提案版本用例数（三方一致） |
| 提质 | Quality Bar v4 ≥80（目标 ≥90）；零红线；契约 100%（通过标准前缀、action+assertion、写用例 `${TIMESTAMP}`、清理 action+assertion、无硬编码 origin、无占位词）；`uncoveredBehaviors=[]`、`invalidBehaviorRefs=[]`；cleanup verified 或如实 blocked + 说明；独立 DB 复核无残留 |
| 提深度 | core 实体 verified 行为数 ≥4 且总量不低于上轮参照（BookStack 86 / Invoicing 88 / ReinPlan 66 个量级）；18 类 kind 中 verified ≥8 类且按能力覆盖 calculation/state_transition/cross_entity/conversion/reversal/negative/validation/persistence/picker_prefill/unsaved_guard/report；verified 行为/用例 ≥1.2；精确数值/状态/跨页断言占比 ≥90%；含不变量/状态反转/部分金额等深度场景；已知缺陷标注 |
| 提广度 | `unmappedNavRoutes=[]`；core 实体全部映射用例；secondary 有读行为或 skipReason；模块/路由覆盖 ≥ 上轮；ReinPlan admin+member 两角色均有凭据、行为证据与用例 role 分布，含权限差异场景；blocked/partial 如实说明 |
| 提速 | 见 §1（中位 ≤17min、≥M/N 轮达标、吞吐 ≥194 cases/h）；同时记录工具/浏览器步骤数、token/cacheRead、最大静默；任何提速不得使质量/清理退化 |

## 4. 稳定性（不可偶然达标）

- 每数据集 N≥3 次**独立冷启动**（全新 workspace/project/session、全新环境与凭据录入、concurrency=1、不重启 worker、不改模型/提示/技能/工具），共 ≥9 次；A+ 建议 N=5。每轮唯一标签，记录 git SHA、模型、`agent_sessions.agent_snapshot` 的 configHash，**全部轮次公开，不得挑优**。
- 单轮达标 = 五维同时满足且零红线。数据集通过 = ≥M/N 轮同时达标（建议 2/3 或 4/5）且任一轮零红线；任一轮数量 <44 或质量 <70 判不达标。
- 时间：中位 ≤17min，P90 ≤20min，max−min ≤ 中位 30%（或 CV ≤25%）；质量轮间差 ≤10 分。
- 重试：仅基础设施故障（API 5xx/网络/DB/Redis/浏览器进程崩溃/worker 未起）可重试并单列，不计入 N；Agent 超时、无提案 idle、闸门卡死、契约红线、清理残留、凭据泄露一律计失败且禁止重试。
- 清理独立复核：平台侧 `browser-ownership.json` + `record_cleanup` 时间线 + 状态无 stale/pending；BookStack 用 DB 轮前/轮后行数 diff、marker 查询、外键/子表孤儿、无标题草稿页检查（历史曾残留）；Invoicing 按 marker 做 UI/API 复核并记录无 Purge blocked 限制；ReinPlan 两角色分别复核。
- 非确定性：确定性评分脚本 + 固定版本语义审计；阈值/脚本随验收存档可复算；M/N 联合 + 全轮零红线 + 方差上限。

## 5. 修复（heal）专项验收

- 触发：运行页“让 Agent 看看” / `POST /v1/executions/:id/heal` / 对话入口；现在由生成主 Agent 同循环处理（先读运行证据、必要时 browser 复现、定位根因，再 `update_test_cases`（+ `save_test_code`）提交提案）。
- 指标：复现/根因分类/提案/apply/验证全链路（`heal_runs.status/classification/round/plan_version_id/verify_execution_id`、`executions run_source='heal'`、`session_events`）；修复成功率（verify passed）≥80%；**0 次**削弱断言/改变测试目标/删清理（对比修复前后 `test_cases` + `plan_versions` hash 与 update 事件）；固定失败集重复 ≥3 批、≥2/3 达标。
- `heal_runs` 的轮次预算、用例级锁、验证状态机是确定性护栏，保留。

## 6. 防作弊 / 通用性检查

- 静态扫描运行期代码/`agent-defaults.ts`/skills：不得出现站点名、URL、IP、账号、站点选择器（`docs/`、`test-datasets/` 与验收脚本读取数据集字段除外）。
- 校验 `agents.is_customized=false`、无 workspace 自定义 agent、`agent_snapshot.source='builtin'`、三数据集 configHash 一致、`pnpm check:agents` 通过；没有按项目名触发实验分支（`worker.ts` 的 `EXP-MA-*` 分支已删除）。
- 提示词模板三数据集一致（仅 URL/项目名/登录/文档/仓库变量）；参数化验收提示词不得注入站点专属 testFocus 偷渡提示（当前 `run_acceptance.py` 的 `build_prompt` 注入 `testFocus`，新验收须去掉，使用同一条通用提示模板）。
- 证据不可伪造：服务端事件时间戳、tool_start/tool_end 配对、提案必须来自 create/update 工具、case 文件与事件匹配、禁止直接 SQL 改用例/版本/人工改 md；凭据扫描 `session_events`/state/md/日志 = 0 明文。

## 7. 现有脚本需要补齐的能力

- 新增 `scripts/acceptance/run_generation_acceptance.py`：plan-only 生成验收（全新 workspace/project/session、通用提示词、自动处理卡片、服务端事件计时、状态/契约/清理采样；输出 JSON）。当前先覆盖单角色，多角色（ReinPlan admin/member）与 5 维完整评分待扩展。
- `scripts/acceptance/run_acceptance.py`：服务端事件计时（主/次口径）、默认串行、去掉 45s idle nudge（或记录并判失败）、`--repeat N`、多环境多角色凭据（ReinPlan admin/member）、完整事件统计（tool/browser_step/token usage/skill_loaded/plan_proposal/test_case_file/configHash/understanding_gate_passed/run_finished/max silence）、每轮契约/状态/重复/清理复核、heal 分阶段与断言削弱检测、标准化 `run.json`。
- `scripts/acceptance/render_report.py`：去掉旧基线工作区与旧脚本指标，改为五维 + 稳定性 + M/N + 方差 + 红线 + 17min + A+/A/B/Fail + 防作弊 + 遗留缺口。
- `scripts/experiments/collect_case_generation_metrics.py`：工作区路径已过时（旧 `workspace_root/session_id/.reintest`），应改为 `workspaces/<wid>/<pid>/.codex/workspace/sessions/sess--<sid>/work/.reintest`；补角色/kind/重复/断言率/清理完整性。
- `scripts/acceptance/heal_workspace.py`：去掉 `experimentId` 隐式依赖。

## 8. 需要同步的过期文档

- `docs/optimization/storage-layout-redesign.md`（仍写 `codex-home/` 与 `sessions/` 直接挂在项目下；实际为项目根 = `CODEX_HOME` = `.codex`，会话在 `.codex/workspace/sessions/sess--<sid>/`）。
- `docs/optimization/acceptance-20261230-storage/summary.md`（记录的是旧 `codex-home` 布局，需标历史或更新）。
- `AGENTS.md` §1.2（存储布局已由另一会话更新；生成侧多 Agent 描述需同步本次清理）。
- `docs/optimization/case-generation-optimization-plan.md`（旧耗时基线/多 Agent 结论适用性需标注）。
- `docs/optimization/test-generation-v2-milestones.md`（补 Understanding Gate/黑板/新里程碑）。
- `docs/optimization/test-generation-agent-architecture-upgrade.md`（补实施状态与最终架构）。
- 用户文档 `packages/docs/web-portal/` 中“11 个内置 Agent”等旧描述需更新为当前 4 个（orchestrator / executor / page-scout / code-exporter）。

## 9. 运行方式（plan-only 生成验收）

```bash
# Invoicing（免登录）单轮
python3 scripts/acceptance/run_generation_acceptance.py --projects invoicing-react-demo --timeout-min 20 \
  --out docs/optimization/acceptance-20261230/invoicing-r1.json

# 稳定性：同数据集 3 次独立冷启动
python3 scripts/acceptance/run_generation_acceptance.py --projects bookstack --repeat 3 --timeout-min 30
```

脚本会创建全新 workspace/project/session、发送通用提示词（不含站点专项 testFocus）、自动应答 pending 卡片、读取服务端事件时间戳计算 T0→plan 提案耗时、采样状态文件与工具分布；超时会调用 `/v1/sessions/:id/abort`。

ReinPlan 验收前置（脚本暂未自动化）：通过 UI/API 上传 `prd-estimate-module.md`、`prd-workflow-module.md`，关联仓库 `dtp-test/team-collaboration-copy`，在环境中声明 `admin`/`member` 角色并分别用安全凭据卡片录入账号；验收提示词使用用户原始范围（估算/收集/工作流，不测发布），并验证两角色行为证据与权限差异用例。
