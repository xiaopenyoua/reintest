# Authoring Plane 对照竞品基线优化（TestSprite · Invoice Ninja Demo）

- 建立日期：2026-12-22
- 背景：同一输入「帮我测试 https://react.invoicing.co/demo 这个示例项目」，竞品 TestSprite 经过 Agent 处理生成 10 条自然语言用例。本专项以此为验收基线，调整 Authoring Plane（orchestrator / discovery / planner / coverage-reviewer）的通用编排、Evidence Brief 契约与提示词/skill，使任何 Web 应用在同一冷启动输入下都能产出**同等质量、数量不少于竞品**的用例。
- 约束：不做任何针对 Invoice Ninja 或单个站点的专项提示词/Agent 特例；improvement 全部是可迁移到任意 Web 应用的通用机制（行为矩阵、安全写入验证、证据契约、覆盖审计回环）。

## 1. 竞品基线：10 条用例的共性特征

| # | 模块 | 标题 | 关键行为/断言 |
|---|---|---|---|
| 1 | Clients | Archive and restore a client | 创建客户 → Archive → Archived 过滤可见 → 恢复 → 回到 Active；清理删除 |
| 2 | Clients | Create a client with contact and address | 公司名/联系人/邮箱/账单地址 → 保存回显 → 详情页字段与 standing → 刷新持久化 → 列表搜索 → 删除 |
| 3 | Expenses | Log an expense for a client | 创建客户 → 记录 $75.25 费用 → 刷新持久化 → Expenses 列表与客户详情 Expenses Tab 均可见 → 删除费用与客户 |
| 4 | Invoices | Mark an invoice as paid | 创建 $150 发票 → Mark Paid → Paid/$0 余额 → Payments 列表出现 $150 付款 → 客户 Paid to Date/$150 与 Balance/$0 → 删除级联 |
| 5 | Invoices | Line item tax is added to the invoice total | 新建 10% 税率 → 应用到 $100 行项目 → 实时显示税 $10/合计 $110 → 保存刷新稳定 → 清理客户与税率 |
| 6 | Invoices | Invoice line items and discount add up correctly | 两行项目（100×2、50.50×3）→ 行小计/合计 $351.50 → 固定折扣 $10 → 总额 $341.50 → 保存刷新 → 列表金额 → 清理 |
| 7 | Payments | Partial payment lowers the invoice and client balance | $300 发票 → 现金支付 $100（关闭邮件）→ 部分支付状态/余额 $200 → 客户 Balance/Paid to Date 与 Payments 列表一致 → 清理 |
| 8 | Products | A saved product fills an invoice line item | 创建 $19.99 产品 → 发票行项目选择产品自动带出描述/单价 → 改数量 3 → 行/总计 $59.97 → 保存 → 清理客户与产品 |
| 9 | Quotes | Quote approval confirmation is spelled correctly | 创建报价 → Approve → 确认文案精确拼写 “Successfully approved quote” → 状态 Approved → 清理 |
| 10 | Quotes | Approve a quote and convert it to an invoice | $250 报价 → Approve → Convert To Invoice → 报价 Converted → 发票列表出现 $250 发票 → 明细一致 → 清理 |

共性（也是“质量相同”的验收标准）：

1. **端到端业务事务**：每条用例自己创建前置实体、执行动作、跨页面验证结果、清理自己创建的数据。
2. **业务不变量与精确数值**：核对数量/单价/折扣/税/合计/余额/已付金额到分，验证计算在保存与刷新后保持。
3. **状态流转与生命周期**：Draft→Approved→Converted、未付→部分支付→已付、Active↔Archived、删除级联。
4. **跨实体/跨页面一致性**：发票金额同步到 Payments 列表、客户 Balance/Paid to Date、客户详情 Tab。
5. **真实 UI 证据**：步骤使用页面实际文案（Add Item、Mark Paid、Enter Payment、Convert To 等），不是猜测。
6. **确定性预期结果**：每条断言都能判定通过/失败，没有“运行时确认”“待确认”“只看看”等占位措辞。
7. **独立性与清理**：唯一数据前缀（`<timestamp>` / `${TIMESTAMP}`），清理步骤及清理后的断言。
8. **优先级规范**：High/Medium/Low 三档，金额计算、支付、状态流转、破坏性操作为 High。

## 2. 优化前 Reintest Authoring Plane（2026-12-21 invoice 验收）差距

对历史验收会话 `65423c58-7511-4296-bb2c-df845ab4d5be`（36 条生效用例、3 份 Brief）复盘：

- **Discovery 没有做安全写入验证**：Brief 明确把“保存/删除业务数据”列入 out-of-scope，导致缺少创建/保存回显、计算结果、状态流转、跨页面一致、清理与级联事实；planner 只能写静态页面/表头/字段存在类用例。
- **用例浅层化**：大量“列表表头可见”“Filter 空态”“表单字段可见”等无业务行为用例；金额计算（税/折扣/部分支付/转换）与跨实体一致性基本缺失。
- **未验证预期**：出现“运行时确认点”“不点 Save”“已知缺陷（未触发校验）”等不可判定或回避写入的写法。
- **优先级不规范**：出现 `P1/P2/P3`。
- **覆盖审计只有区域级矩阵**：没有按实体行为逐条核对，无法发现“verified 行为未被用例覆盖”“只有可见性断言”等缺口。
- **证据 Brief 容量偏小**：30 facts / 12,000 字符，复杂应用只能容纳静态页面事实，挤掉了行为事实。

## 3. 本次通用改动

| 层面 | 改动 |
|---|---|
| Evidence Brief 契约 | 新增可选 `behaviors`（`B1...`，`area/kind/status/claim/refs`；13 类通用行为 kind）；上限提升到 48,000 字符 / 60 facts / 80 behaviors / 40 coverage；校验 `verified` 必须引用事实；digest 摘要包含 behavior 统计；自动裁剪会同步降级失效引用。 |
| Discovery（soul + `web-app-exploration` skill） | **安全写入行为验证**成为必做项：用唯一前缀创建自建数据 → 验证保存回显/计算/状态流转/跨实体联动/刷新持久化 → 清理并确认（含级联观察）；明确安全边界（只动自建数据、关闭邮件/外部副作用、不可逆则停在最终提交前）；按实体依赖顺序先建前置实体再在依赖表单中点击选择；优先 3–6 个核心业务实体，导航分区多时不盲目全扫；保存阶段性 Brief 后必须完成核心实体行为自检才能收尾；优先记录动态行为而非静态表头；预算提升至 420s / 120 次探索调用。 |
| Planner（soul + `natural-language-test-cases` skill） | 新增通用**行为覆盖矩阵**（实体 CRUD/生命周期、业务不变量与计算、状态流转、跨实体链路、认证、搜索筛选、校验/边界/负向、清理）；每个 verified 行为必须落到用例、每个主要实体至少一条端到端事务用例；禁止静态浅层用例作为主要覆盖；断言必须确定，禁止“运行时确认/不点 Save”等措辞；用例必须包含 `清理：` 与清理断言；`priority` 仅 High/Medium/Low。 |
| Coverage Reviewer（soul + `coverage-audit` skill） | 新增 `behaviorCoverage` 审计：逐条 Brief behavior 检查是否被用例真实断言；标出浅层静态用例、不可判定预期、缺少清理、优先级不合法、重复/子集；`gaps` 必须带可执行 `suggestedIntent` 供回填。 |
| Orchestrator | 全站规划闭环：检查 coverage + behaviors → 必要时一次聚焦 discovery 补探索 → planner 首次提交 → coverage-reviewer 审计 → 将 gaps/suggestedIntent 交 planner 聚焦回填 → 复查（coverage-reviewer 每会话最多 2 次，planner 不限次数）。 |
| 平台确定性防线 | `create_test_cases` / `update_test_cases` 写入前规范化优先级（P0→High、P1→Medium、P2/P3→Low、中文/大小写变体→High/Medium/Low），分类名大小写不敏感合并；浏览器工具只允许 discovery 对本会话输入的唯一前缀/自建记录执行修改/删除/归档/取消等破坏性操作（既有数据会被硬拦截），并支持 combobox/option/menuitem 元素与 textarea/select 赋值，SPA 打开/点击后等待真正渲染出文本或交互元素；`list_test_cases` 在首次 apply 前也返回待审提案（含 proposed），供审计/去重读取。 |

## 4. 验收方法

1. 在 Reintest 输入框输入与竞品相同的 prompt：`帮我测试 https://react.invoicing.co/demo 这个示例项目`（不附加项目专项提示词）。
2. 等待 Authoring Plane 产出待审用例提案（不执行运行）。
3. 与第 1 节 10 条基线逐项对照：
   - 数量 ≥ 10；
   - 覆盖模块（Clients/Expenses/Invoices/Payments/Products/Quotes 及设置/搜索等）不少于竞品，且包含金额计算、状态流转、跨实体一致、持久化、清理；
   - 每条用例具备：自包含前置数据与清理、可判定断言（精确数值/状态/文案）、真实 UI 文案、规范优先级；
   - 无“运行时确认/待确认/不点 Save”等不可判定措辞。
4. 泛化验收：同流程在至少 2 个不同形态的 Web 应用上重复，确认提升来自通用机制而非单站特化。

## 5. 本地验证记录（2026-12-22）

本地直连 Agent runtime，以用户原句 `帮我测试 https://react.invoicing.co/demo 这个示例项目` 跑通 Authoring Plane 全链路（本地默认模型 `DeepSeek-V4.1-Flash`，非竞品使用的模型）：

- Discovery 首轮 + 1 次聚焦补探索后，Evidence Brief 产出 26 条 verified 事实、16 条 behaviors（10 verified / 3 partial / 3 missing），覆盖入口会话、Client 新建校验、Product 新建与回读、Invoice 新建/行项计算/保存回显/Mark Sent 状态流转/刷新持久化、Payment 表单预填、列表筛选等真实行为；未完成验证的 Quote 转换、Partial 支付提交被如实标记为 missing/partial。
- 第二轮通用优化（不与具体项目绑定）：discovery 每会话上限放宽到 3 次（首次 + 最多两次聚焦补探索）、默认预算 900s/300 次探索调用；Brief 新增 `cleanup_behavior_not_recorded` 告警；Planner/Coverage Review 强化“写入类用例必须带清理步骤与清理后断言，没有安全清理路径不写写入用例”；浏览器安全保护支持按自建前缀/自建记录行上下文放行清理操作。
- Planner 基于 Brief 产出 **16 条**待审提案（≥ 竞品 10 条），包含精确金额与状态断言、跨页面/持久化验证、缺陷复现、前置与清理步骤，并使用页面真实 UI 文案；Orchestrator 随后调用 coverage-reviewer 按 `behaviors` 逐条审计并把可执行 `suggestedIntent` 交回 planner 回填。
- 验证也暴露并修复了通用工具问题：SPA 慢渲染被误判空页（已加有界渲染等待）、headlessui/combobox 选项未暴露导致无法选择关联实体（已把 option/menuitem/combobox 加入快照并支持 textarea/select 赋值）、首次 apply 前 `list_test_cases` 看不到待审提案、分类名大小写不一致产生 `clients-2`、安全保护误拦截对自建记录的清理、Planner 在步骤里写条件分支/“若被拦截”等。

### 第三轮通用优化（2026-12-22）

- Discovery 行为验证升级为 7 步通用清单：创建（含前置实体选择）→ 回显/持久化 → 编辑 → 多字段金额/数量/折扣/税组合与部分值余额 → 行/详情 Actions 状态或转换动作（含生成子实体与清理链）→ 跨实体联动（如产品带入行项）→ 立即清理并确认；完成后在预算内继续下一个可写实体。
- 预算/超时提醒时优先清理本轮自建数据再保存 Brief；Orchestrator 对未清理记录要求后续 focused 补探索清理或明确列出遗留。
- Planner 要求对 Brief 中 verified 的 `state_transition / calculation / cross_entity` 行为给出前后状态、精确金额或关联实体断言；Brief 未覆盖时先最小 probe 再写用例。

- 第三轮运行中发现并修复的通用问题：浏览器自建数据所有权（唯一前缀/创建记录 URL）改为按会话持久化，后续补探索/清理轮次也能清理前一轮自建记录而仍拦截既有数据；Evidence Brief 上限提升至 48,000 字符 / 60 facts / 80 behaviors，避免合并多轮 Brief 时裁剪事实导致 behaviors 被降级为 partial；Orchestrator 增加“规划请求结束前必须已提交待审提案”的兜底约束。

### 第三轮验收结果（2026-12-22，workspace Generic Bench b95669 / project 1ab4b1c6）

- 同输入 `帮我测试 https://react.invoicing.co/demo 这个示例项目`，Authoring Plane 经 3 次 discovery 聚焦补探索（最终 Brief 60 条 verified 事实、43 条 behaviors：30 verified / 10 partial / 3 missing）后，Planner 产出 30 条待审用例（≥ 竞品 10 条），随后 coverage-reviewer 审计并回填。
- 与竞品 10 条对照：已覆盖 Quote Mark Sent→Approve（含精确文案缺陷 “Successfully apporved quote”）与 Quote 删除清理、Invoice Mark Paid 自动生成 Payment 及删除 Payment 后的状态/余额回退、Invoice 行项金额/数量与状态流转、Clients 创建/搜索/删除、Products 创建/删除、Settings/Reports 结构等；仍缺 Expenses 写入、发票税额/折扣、部分支付、Product 带入发票行项、客户端 Archive/Restore、Quote→Invoice 转换的深度验证。
- 清理：首轮 discovery 创建的自建数据（客户 0097/0098、产品、发票 #0049）全部 Delete/Purge 确认清理；第二轮发现软删客户 0099 在 Deleted 视图 Purge 不可达（站点行为差异），如实记录为 partial；在用例侧仍要求每条写入用例带清理步骤与清理后断言。

### 第四轮通用优化（2026-12-22）

- Discovery：所有有列表数据/创建入口的主要实体至少完成 create → read → cleanup 冒烟（完整金额/状态/转换验证集中在最重要的 3–6 个实体）；Actions/“...”菜单中跨实体创建/转换入口（New X / Convert / Clone）默认点开验证预填/生成链；可逆生命周期动作（Archive/Restore 等）验证正向与恢复；折叠/高级金额字段（Tax/Discount/Shipping 等）展开验证；规划前通用覆盖自检与最多 3 次 discovery 聚焦补探索。
- 可靠性：Orchestrator 对 malformed/未返回 Brief 的子 Agent 结果重试；规划请求结束前必须有 planner 提案；Brief 上限 48k/60/80/40；跨轮次自建数据所有权按会话持久化。
