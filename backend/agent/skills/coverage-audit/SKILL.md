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

## 覆盖矩阵检查

按主要功能区域逐项检查：

1. **每个 covered 的主要区域/流程**是否至少有一条用例到达关键页面/状态并断言具体可见结果；
2. **增删改查与表单流程**是否覆盖创建、查看/列表、编辑、删除，或至少覆盖校验/错误行为；
3. **认证与会话**是否覆盖登录成功、空/错误凭据失败、登出/会话失效、未登录访问受保护页面；
4. **列表/搜索/筛选**是否覆盖结果、筛选/排序、空态/无结果；
5. **边界与异常**是否覆盖必填/格式校验、非法输入、重复提交、权限拒绝、404/错误页；
6. **数据与清理**是否覆盖写入数据的唯一前缀与清理步骤，是否避免破坏站点既有数据；
7. **关系元数据**：`dependsOn` 是否只引用真实存在的前置用例、是否成环、`mutates` 资源族是否一致、`isolationScope` 是否合理、`orderIndex` 是否与业务顺序一致；
8. **证据一致性**：用例断言的字面量是否来自 verified 事实；把未验证推断当断言的用例要标出；
9. **重复与重叠**：按标题语义与步骤相似度找近似重复/子集用例，指出应合并还是保留（保留时必须说明行为差异）；
10. **优先级与风险**：认证、支付/结算、破坏性操作、权限绕过是否排在更高优先级。

## 输出格式

用 JSON 或紧凑 Markdown 输出：

- `coverageMap`：每个区域 `{ area, status: covered|partial|missing, caseKeys: [...], evidenceRefs: [...], note }`；
- `gaps`：`[{ area, missingBehavior, whyItMatters, evidenceRef, suggestedIntent, priority }]`；
- `overlaps`：`[{ caseKeys, reason, recommendation: merge|revise|keep }]`；
- `relationIssues`：`[{ caseKey, field, problem, suggestion }]`；
- `summary`：一段简短中文结论，说明是否可以进入运行或还需要补充哪些用例。

每条建议必须引用证据或具体 caseKey，不写空泛评价；不要建议削弱断言或把未验证猜测当作预期。若证据本身不足，明确建议先补探索/补 Brief，而不是凭猜测补用例。
