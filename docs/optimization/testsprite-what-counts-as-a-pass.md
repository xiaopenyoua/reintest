# TestSprite 用例字段「What counts as a pass」调研

- 日期：2026-12-23
- 来源：TestSprite 官方文档（docs.testsprite.com）
  - Edit Steps & Rerun：https://docs.testsprite.com/web-portal/core/ui/ui-rerun#edit-steps-&-rerun
  - Managing Test Cases：https://docs.testsprite.com/web-portal/core/working-with-test/managing-test-cases
  - Test Detail：https://docs.testsprite.com/web-portal/core/working-with-test/test-detail

## 结论

TestSprite 测试用例确实有顶层 pass criterion 字段，UI 文案为 **“What counts as a pass”**。

官方原文：

> The run is **judged against** the `What counts as a pass` field at the top, not the steps. If your edits change what the test proves, update it too, or the run can do exactly what you asked and still fail.

另一处把同层概念描述为 **Test Description (Prompt)**：

> the natural-language statement of what the test verifies, which the run is judged against

## 作用

1. 定义整条用例的可判定验收标准；运行时 Passed / Failed / Blocked 以它为准。
2. 与步骤解耦：步骤是操作和局部 assertion 证据；步骤全执行完也不等于通过。
3. 编辑 steps / Auto-Heal 修定位器时必须保持它同步；改变测试意图要同步改它，否则会出现“步骤照做但仍失败”。
4. 约束修复不得为了通过而篡改期望（“never changes what a test expects just to make it pass”）。
5. 失败归因时 judge 区分 app wrong / test wrong / environment blocker。

## 对 Reintest 的启示

- 现有 `test_cases.description` 混合了目标、依据、前置数据、清理与编号规则；`steps` 只有 action/assertion。
- 缺少清晰的顶层 pass criterion，导致用例描述更像计划说明而不是判定标准。
- 通用优化方向（待确认/实施）：
  - 用例描述固定包含独立的“通过标准 / What counts as a pass”段落，只写最终可观察结果（状态、精确金额、列表/详情/跨页面结果、清理结果），不复述步骤；
  - Planner 与 Coverage Reviewer 检查每条用例的 pass criterion 是否具体可判定、是否与 assert 步骤一致；
  - Runtime 判定期以此作为总体验收条件，step assertions 作为证据。
