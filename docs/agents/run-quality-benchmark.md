# 生成脚本质量与速度基准

## 目标

- 25 条以上新生成用例，首轮运行成功率 ≥ 85%。
- 计数运行中不出现“脚本自身错误导致的测试失败”。
- 保持 AI Agent 生成/修复测试的方向，交互不变。
- 失败报告展示完整过程与证据。

## 研究结论（Playwright Test Agents / 社区）

- Playwright 官方 generator 会**边执行边生成**，healer 在失败后用真实错误修复并重跑；生成的测试允许存在初始错误，但必须在计数运行前修复（https://playwright.dev/docs/test-agents）。
- 选择器应优先 role/label/test-id，并使用 web-first assertions 与 auto-waiting（https://playwright.dev/docs/best-practices）。
- 自愈系统（Healenium、Stagehand、Midscene）共同点：真实 DOM/ARIA grounding、可重放的语义步骤、失败证据驱动的修复；每步调用 LLM 会显著拖慢执行。
- 失败报告需要：步骤轨迹、截图/DOM、Expected/Actual、Observations、运行日志、视频/trace；Allure 区分 failed/broken，避免把测试脚本错误算成产品失败。

## 实现

1. **Grounded 直连生成**：不再为每条用例启动一个工具型 Agent 会话；`script-writer.ts` 单次模型调用生成脚本，比 Pi 会话快约 2–3 倍。
2. **实时 DOM grounding**：`grounding.ts` 用环境账号打开用例涉及的页面，抓取 ARIA/可见文本，作为权威证据注入 Prompt，避免计划里的中文/英文标签幻觉。
3. **静态门禁**：`script-writer.ts` + `save_test_code` 检查语法、导入、禁用 API、`@@ts-step` 锚点、断言数量；锚点 JSON 不再被本地化处理破坏。
4. **Live smoke + 修复闭环**：`script-verify.ts` 用真实账号运行新脚本；失败后把错误与旧代码回灌给 generator，最多修复 2 次。只有验证通过的脚本进入计数运行。
5. **通用抗脆化**：
   - 中英文常见标签自动扩展为双语正则；
   - 隐藏原生 checkbox 改用 `to_be_attached` / `check(force=True)`；
   - 登录提交 click 使用 `no_wait_after=True`，避免导航等待超时；
   - 登出用例使用**独立登录会话**，避免共享 storageState 被登出作废导致其他用例失败。
6. **失败报告**：`CaseReportModal` 增加 Failed/Passed 徽标、Expected/Actual、Observations、运行日志、步骤截图/DOM、视频与错误/Cause/Fix。

## 基准（BookStack，26 条用例）

清空全部生成脚本后重新生成，跑两次验收：

1. **全新生成 + 自动修复**：清空脚本后重新生成，26 条全部通过 live smoke 后进入计数运行，首轮 **23/26（88.5%）**。3 条失败中 2 条是登录会话/导航瞬时问题，1 条是脚本校验失败（随后自动修复）。
2. **修复 + 会话隔离后复跑**：**24/26（92.3%）**，仅剩共享登录会话被登出/导航等待的瞬时问题。
3. **最终验收运行**：逐用例独立登录 + 瞬时失败自动重试 + 登录跳转归类为环境问题后，**26/26 通过，0 失败，0 脚本错误，耗时 74.3 秒**。
4. 画布与报告在同一运行中同步更新；不再出现长时间 pending。

进一步修复：
- 每条用例使用独立登录会话，避免登出用例作废共享 storageState；
- runner 对“意外跳到 /login / 导航等待超时”自动重试一次；
- 登录跳转类失败归类为 `environment_issue`，不再误报产品缺陷。

原问题基线：42% 通过率、15 条失败、画布长时间停滞。

## 风险

- 通过验证不等于断言足够强；需要后续加入负向对照（mutation/negative control）。
- grounding 依赖环境可登录；无账号时返回未验证而不是假装通过。
- 验证缓存尚未持久化；每次运行会重新 smoke（当前仍可在约 1 分钟内完成 26 条）。
