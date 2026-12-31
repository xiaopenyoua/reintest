# 端到端测试用例生成：目标倒推的里程碑架构（2026-12-24 重构）

本文从竞品录屏的**期望结果**倒推，而不是在旧提示词/旧工具上打补丁。改造范围：生成测试用例阶段的底层 Agent 定义、工具契约、skill、状态机与确定性闸门。

## 1. 期望结果（最终产物）

对任意 Web 应用输入一句目标（例如“帮我测试 <URL> 这个示例项目”），最终在 Plan 面板得到一份待审提案：

1. 数量与覆盖达到竞品视频水准（功能丰富的应用通常 10+ 条，竞品示例 11 条）：覆盖主要业务模块、计算、状态流转、跨实体联动、持久化、转换/删除回退、未保存离开提醒、报表、清理等真实行为，而不是静态“表头可见”用例。
2. 每条用例是自包含的端到端事务：创建自己的唯一前缀数据 → 执行真实操作 → 断言精确状态/金额/跨页面结果 → 彻底清理（软删需 Purge 并复查 Active 与 Deleted/Archived 视图）。
3. 每条用例有顶层 **What counts as a pass**（`description` 以 `通过标准（What counts as a pass）：` 开头），写最终可观察判定条件；`steps` 用真实 UI 文案区分 `action` / `assertion`，断言可判定，无条件分支与“运行时确认”占位。
4. 每个断言都能追溯回探索阶段 `record_behaviors` 的真实证据（`behaviorRefs`），每个 verified 行为至少被一条用例证明。
5. 探索过程中创建的数据在写用例前已清理并验证消失；应用回到探索前状态。
6. 探索过程对用户可见：实时备注（Exploration Notes）、实时浏览器、A2UI 摘要/审阅卡片、逐用例 Markdown 文件与 Plan 提案。

## 2. 从结果倒推所需环节

```
用例提案(在建)
  ⇐ 覆盖审计：verified 行为全覆盖 + 通过标准/步骤/清理/元数据可判定 + 去重
    ⇐ 用例编写：behaviorRefs 追踪、真实 UI 文案、精确数值与状态、清理/Purge 断言
      ⇐ 清理闸门：所有自建记录已删除/Purge，Active/Deleted/Archived 视图均复查无残留
        ⇐ 行为证据台账：按实体×行为族执行安全写入探测，记录 before/after/observed/values
          ⇐ 应用清单：主导航/路由/实体（core/secondary）/真实 Actions/capabilities
            ⇐ 入口与鉴权：项目、环境、凭据安全卡片、URL 重定向、探索笔记骨架
```

因此系统必须围绕五个不可跳过的决策点组织：

| 决策 | 问题 | 判定方式 |
|---|---|---|
| 范围与假设 | 哪些模块是 core、哪些是 secondary？是否有阻塞决策？ | `record_inventory` 的 goal/auth/pages/entities；A2UI 仅问真正阻塞项 |
| 探测什么 | 每个实体 UI 暴露了哪些能力？ | inventory 的 capabilities + 真实 Actions 自动推导必需行为缺口 |
| 证据是否成立 | 行为是否真的验证过？ | `record_behaviors` 的 verified 必须带具体 evidence；无法执行必须 blocked+原因 |
| 能否进入用例编写 | 探索数据是否清干净、证据是否完整？ | 确定性 `gateTestDesignToolCall` + `record_cleanup` 校验 |
| 用例是否合格 | pass criterion、步骤、清理、追踪是否完整？ | `validateCaseContract` + `get_test_design_status.caseCoverage` + coverage-audit skill |

## 3. 里程碑（步骤与退出条件）

| # | 里程碑 | 工具 | 技能 | 退出条件 |
|---|---|---|---|---|
| 0 | Intake 准备 | `get_project_info` / `get_environment_info` / `create_project` / `update_environment` / `AskUserQuestion` / `write_exploration_notes` | `web-app-exploration` | 项目/环境就绪；探索笔记骨架已写；阻塞假设已澄清（否则按推荐默认推进） |
| 1 | Inventory 清单 | `browser`（snapshot/click/type/open/screenshot）+ `record_inventory` | `web-app-exploration` | 入口/鉴权/主导航已勘察；3–6 个 core 实体与 secondary 跳过的理由；实体路由、hasList/hasCreate、Actions、capabilities 已记录 |
| 2 | Probing 行为验证 | `browser` + `record_behaviors` + `get_test_design_status` | `behavior-probing` | 必需行为缺口为 0，或每项都有 `blocked` 及原因；记录精确 toast/金额/状态/跨实体结果 |
| 3 | Cleanup 清理闸门 | `browser` + `record_cleanup` | `behavior-probing` | 所有浏览器观察到的自建 marker/登记记录在每个相关视图均有 `present:false` 检查；软删已 Purge；无新数据使验证过期；或如实 blocked+原因 |
| 4 | Drafting 用例编写 | `get_test_design_status` + `list_test_cases` + `get_coverage_snapshot` + `create_test_cases` / `update_test_cases` + `render_a2ui` | `natural-language-test-cases` | 待审提案包含竞品级用例；每条含通过标准、真实 action/assertion、唯一前缀、清理/Purge、合法 behaviorRefs、关系元数据；写入 `.reintest/test-cases/<caseKey>.md` |
| 5 | Review 覆盖审计 | `get_test_design_status` + `list_test_cases` + `update_test_cases` + `render_a2ui` | `coverage-audit` | `uncoveredBehaviors=[]`、`invalidBehaviorRefs=[]`、清理 verified/blocked、用例契约自查通过 |

> 注：本表为 2026-12-30 升级前的六里程碑版本；`understanding` 里程碑已插入（见 §8），现行链条为 `intake → inventory → probing → cleanup → understanding → drafting → review`。

## 4. 工具重构（增量状态，替代手写大文档）

| 工具 | 职责 | 关键契约 |
|---|---|---|
| `record_inventory` | 写入 goal/auth/conventions/pages/entities | entity 必须有 name/priority；capabilities 限定枚举；`actions` 与 capabilities 共同推导必需行为；返回缺口与 nextActions |
| `record_behaviors` | 增量 upsert `B1...` 行为证据 | 18 类通用 kind；verified 必须带具体 evidence；blocked 必须写原因；返回剩余缺口/清理状态 |
| `record_cleanup` | 登记并验证清理 | `action:"verify"` 要求每个已知 marker 至少一条 `present:false` 检查且无 `present:true`；`register` 登记记录；`blocked` 需 notes；浏览器自动观察到的 owned markers/URLs 并入待验证集合，新写入会使 verify 过期 |
| `get_test_design_status` | 唯一事实源 | 里程碑、清单、行为台账、必需行为矩阵、缺口与建议探测、清理状态（含 stale/pending markers）、用例追踪、nextActions |
| `create_test_cases` / `update_test_cases` | 提交待审提案 | 校验通过标准前缀、action+assertion、behaviorRefs 存在且新建必填、写入类 `${TIMESTAMP}` + 清理 action + 清理 assertion；写入 `.reintest/test-cases/<caseKey>.md` 与 `test_case_file` 事件；记录 `behaviorRefs` 到 `runSettings` 与状态台账 |
| `get_coverage_snapshot` / `list_test_cases` | 去重与现状 | 保留；审计前查重 |
| `render_a2ui` / `AskUserQuestion` | 用户沟通 | 探索摘要、未决预期、计划审阅卡；声明式 A2UI v1.0 |
| `write_exploration_notes` / `read_exploration_notes` | 实时探索笔记 | 继续作为 Exploration 面板数据源 |

确定性闸门 `gateTestDesignToolCall`（worker `toolCallGate`，heal 请求豁免）：
- 状态缺失 → 拒绝 `create_test_cases`，提示先走 inventory/behaviors/cleanup；
- 清单缺失 → 拒绝；
- 清理 pending/stale → 拒绝（列出待验证标记与 verify 方式）；
- 必需行为缺口未关闭 → 拒绝并返回前 10 条缺口与建议探测；
- `update_test_cases` 在既有提案审计阶段允许在清理通过后修正，避免阻断修复；旧会话无状态时兼容放行。

## 5. Skill 重构

| Skill | 输入/输出 | 内容要点 |
|---|---|---|
| `web-app-exploration` | 页面 → 探索笔记 + inventory | 入口/鉴权、主导航、core/secondary 选择、表单/Actions/capabilities 识别表、精确观察、notes 骨架 |
| `behavior-probing`（新增） | inventory → 行为证据 + 清理通过 | 探测循环、安全边界、证据字段契约、按能力/kind 的探测配方（计算多行/折扣/税、全额与部分支付、状态链、picker 预填、转换、删除回退、未保存离开、报表、负数校验）、Purge 与生命周期视图验证 |
| `natural-language-test-cases` | verified 证据 → 待审提案 | 通过标准、字段与步骤规则、数据/清理契约、behaviorRefs 追踪、覆盖组合、优先级/分组/依赖、缺陷标注 |
| `coverage-audit` | 提案 → 修订后提案 | 以 `get_test_design_status` 为准的覆盖/可判定性/追踪/清理/元数据审计与修复闭环 |

## 6. 与旧实现的差异

- 不再依赖单次 `save_evidence_brief` 大 JSON 和 `declare_evidence_gap`；主 Agent 使用增量状态工具，缺口由状态自动推导而不是靠模型自述。Evidence Brief 及其兜底桥接（`synthesizeBriefFromTestDesignState`）已随 2026-12-30 升级整体移除。
- 探索数据清理从“提示词要求”升级为确定性闸门：浏览器 owned markers 自动并入验证集合，未 verify 或 verify 后新建数据都会阻止 `create_test_cases`。
- 用例契约从提示词约定升级为工具校验：通过标准前缀、action/assertion、behaviorRefs、唯一前缀、清理 action+assertion、软删 Purge 检查；并生成逐用例 Markdown 文件。
- 浏览器快照新增无 ARIA role 自定义可点击控件（`clickable`）暴露，解决 Lifecycle 等下拉无法操作的问题；安全守卫覆盖 orchestrator。
- 内部 Agent system 枚举由 `test-generation` 重命名为 `generation`（迁移 `0036_agent_system_generation.sql`），所有提示词/工具/skill/文档不再使用“测试生成”表述。

## 7. 实现位置

| 主题 | 文件 |
|---|---|
| 领域模型 | `backend/agent/src/test-design/types.ts` |
| 持久化/事件 | `backend/agent/src/test-design/state.ts` |
| 覆盖矩阵/里程碑/nextActions | `backend/agent/src/test-design/coverage.ts` |
| 新工具/闸门/契约校验/用例文件 | `backend/agent/src/test-design/tools.ts` |
| 主 Agent prompt 与默认工具 | `packages/shared/src/agent-defaults.ts`、`packages/shared/src/agent-tools.ts` |
| Skill 绑定/目录 | `packages/shared/src/agent-skills.ts`、`backend/agent/skills/*/SKILL.md` |
| Worker 闸门/兜底 | `backend/agent/src/worker.ts` |
| 浏览器 clickable 快照与所有权 | `backend/agent/src/browser.ts`、`browser-tool.ts` |
| 提案校验/文件/追踪 | `backend/agent/src/tools.ts` |
| 离线 smoke | `backend/agent/src/smoke-test-design.ts`（`pnpm --filter @reintest/agent smoke:test-design`） |

## 8. 2026-12-30 升级：理解闸门与知识黑板

- 里程碑扩展为 `intake → inventory → probing → cleanup → understanding → drafting → review`。
- `TestDesignState` 新增 `knowledge[]`（unknown / hypothesis / contradiction；open + blocking 或 open contradiction 阻塞闸门）与 `understanding`（summary + draftStrategy.mode single|parallel + 覆盖全部 core 实体的 slices）；`record_behaviors` 新增 `source/confidence`，verified 仅接受 browser 观察来源。
- 新增工具 `record_understanding`；`get_test_design_status` 返回 `understanding` 与 open knowledge；`gateTestDesignToolCall` 在行为缺口之后增加 Understanding Gate；首次通过时 worker 写 `understanding_gate_passed` 事件并 steer 进入起草（parallel 模式提示派生只读起草子 Agent）。
- 旧 Evidence Brief / planner 兜底 / 固定多 Agent 专家已移除；生成与修复统一走主 Agent 循环（详见 `docs/optimization/test-generation-agent-architecture-upgrade.md` 与 `codex-app-server-usage-audit-20261230.md`）。
