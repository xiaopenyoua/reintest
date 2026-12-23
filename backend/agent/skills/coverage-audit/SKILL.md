---
name: coverage-audit
description: 只读审计测试计划与 Evidence Brief 的覆盖差距、重复用例和关系元数据问题，输出缺口清单与建议补充方向。
---

# 覆盖审计

覆盖审计是**只读**审阅：对照证据简报（Evidence Brief）的覆盖区域与已验证事实、现有或待审用例，检查用例集是否充分且不重复，并给出可执行的补充建议。审计本身不新增、不修改任何用例。

## 审计输入

- Evidence Brief 的 `coverage` 区域清单（covered / partial / missing）与 verified 事实；
- 当前生效用例与待审提案中的用例（标题、描述、步骤、优先级、关系字段）；
- 项目记忆中的业务规则与已知问题（用于识别高风险区域）。

## 行为覆盖审计（核心）

读取 Evidence Brief 的 `behaviors`（实体/流程行为矩阵）。逐条检查：

1. 每条 `status=verified` 的行为是否至少有一条用例在步骤或断言中验证了它（按实体、动作与预期结果语义匹配，不靠关键字硬匹配）；未覆盖或只覆盖部分断言的行为必须进入 `gaps`。
2. 检查行为矩阵维度是否齐全：实体 CRUD/生命周期、业务不变量与计算（精确数值）、状态流转与跨页面/跨实体连带结果、跨实体关联、刷新持久化、校验/边界/负向、认证/会话、清理与级联。
3. 识别并标出不可执行或低价值用例：只有“表头/字段可见/页面打开无报错”的静态浅层用例；断言没有具体预期结果的用例；把未验证行为写成“运行时确认/可能/待确认/不点 Save/只看看”的用例；包含条件/分支步骤（“若出现…则…”“如果…”“若被拦截”“如有确认弹窗则确认”）的用例；写入类用例缺少唯一前缀测试数据或清理步骤的用例；预期结果与 verified 事实矛盾的用例。
4. 每条 `gaps` 必须给出可执行的 `suggestedIntent`（建议标题/目标/关键断言与要验证的行为），供后续聚焦补写直接使用，不要只写“覆盖不足”。

## 覆盖矩阵检查

按主要功能区域逐项检查（结合上面的行为审计）：

1. **每个 covered 的主要区域/流程**是否至少有一条用例到达关键页面/状态并断言具体可见结果；
2. **增删改查与表单流程**是否覆盖创建、查看/列表、编辑、删除，或至少覆盖校验/错误行为；
3. **认证与会话**是否覆盖登录成功、空/错误凭据失败、登出/会话失效、未登录访问受保护页面；
4. **列表/搜索/筛选**是否覆盖结果、筛选/排序、空态/无结果；
5. **边界与异常**是否覆盖必填/格式校验、非法输入、重复提交、权限拒绝、404/错误页；
6. **数据与清理**是否覆盖写入数据的唯一前缀与清理步骤，是否避免破坏站点既有数据；
7. **关系元数据**：`dependsOn` 是否只引用真实存在的前置用例、是否成环、`mutates` 资源族是否一致、`isolationScope` 是否合理、`orderIndex` 是否与业务顺序一致；
8. **证据一致性**：用例断言的字面量是否来自 verified 事实（含 behaviors）；把未验证推断当断言、或使用“运行时确认/可能/待确认/不点 Save”等未验证措辞的用例要标出；
9. **重复与重叠**：按标题语义与步骤相似度找近似重复/子集用例，指出应合并还是保留（保留时必须说明行为差异）；
10. **优先级与风险**：认证、支付/结算、金额计算、状态流转、破坏性操作、权限绕过是否排在更高优先级；`priority` 是否严格为 `High | Medium | Low`（发现 `P0/P1/P2/P3` 或中文优先级要报 relationIssues/gaps）。

## 输出格式

用 JSON 或紧凑 Markdown 输出：

- `coverageMap`：每个区域 `{ area, status: covered|partial|missing, caseKeys: [...], evidenceRefs: [...], note }`；
- `behaviorCoverage`：每条 Brief behavior `{ behaviorId, area, kind, status, coveredBy: [caseKey], note }`；未覆盖的列入 gaps；
- `gaps`：`[{ area, behaviorId?, missingBehavior, whyItMatters, evidenceRef, suggestedIntent, priority }]`；`suggestedIntent` 要具体（标题/目标/关键断言/建议数据与清理），优先补齐 verified 行为；
- `overlaps`：`[{ caseKeys, reason, recommendation: merge|revise|keep }]`；
- `relationIssues`：`[{ caseKey, field, problem, suggestion }]`；
- `summary`：一段简短中文结论，说明是否可以进入运行或还需要补充哪些用例。

每条建议必须引用证据或具体 caseKey，不写空泛评价；不要建议削弱断言或把未验证猜测当作预期。若证据本身不足，明确建议先补探索/补 Brief，而不是凭猜测补用例。
