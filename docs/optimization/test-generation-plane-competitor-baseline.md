# 测试生成链路 对照竞品基线优化（TestSprite · Invoice Ninja Demo）

> ⚠️ **历史档案**：本文写于 2026-12-22，描述当时的旧多 Agent 架构（discovery / planner / healer / Evidence Brief 等）。这些组件已于 2026-12-30 移除，现行架构以仓库根 `AGENTS.md` §1.1/§1.2 为准。本文仅保留历史研究与决策价值，不代表现行实现。
>
> §2–§5 及历轮优化记录中的 discovery/planner/coverage-reviewer/Evidence Brief 链路已移除；保留价值主要在 §1 竞品基线与录屏逆向结论（Quality Bar v4 的出处，见 AGENTS.md §5）。

- 建立日期：2026-12-22
- 背景：同一输入「帮我测试 https://react.invoicing.co/demo 这个示例项目」，竞品 TestSprite 经过 Agent 处理生成 10 条自然语言用例。本专项以此为验收基线，调整 测试生成链路（orchestrator / discovery / planner / coverage-reviewer）的通用编排、Evidence Brief 契约与提示词/skill，使任何 Web 应用在同一冷启动输入下都能产出**同等质量、数量不少于竞品**的用例。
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

## 2. 优化前 Reintest 测试生成链路（2026-12-21 invoice 验收）差距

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
2. 等待 测试生成链路 产出待审用例提案（不执行运行）。
3. 与第 1 节 10 条基线逐项对照：
   - 数量 ≥ 10；
   - 覆盖模块（Clients/Expenses/Invoices/Payments/Products/Quotes 及设置/搜索等）不少于竞品，且包含金额计算、状态流转、跨实体一致、持久化、清理；
   - 每条用例具备：自包含前置数据与清理、可判定断言（精确数值/状态/文案）、真实 UI 文案、规范优先级；
   - 无“运行时确认/待确认/不点 Save”等不可判定措辞。
4. 泛化验收：同流程在至少 2 个不同形态的 Web 应用上重复，确认提升来自通用机制而非单站特化。

## 5. 本地验证记录（2026-12-22）

本地直连 Agent runtime，以用户原句 `帮我测试 https://react.invoicing.co/demo 这个示例项目` 跑通 测试生成链路 全链路（本地默认模型 `DeepSeek-V4.1-Flash`，非竞品使用的模型）：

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

- 同输入 `帮我测试 https://react.invoicing.co/demo 这个示例项目`，测试生成链路 经 3 次 discovery 聚焦补探索（最终 Brief 60 条 verified 事实、43 条 behaviors：30 verified / 10 partial / 3 missing）后，Planner 产出 30 条待审用例（≥ 竞品 10 条），随后 coverage-reviewer 审计并回填。
- 与竞品 10 条对照：已覆盖 Quote Mark Sent→Approve（含精确文案缺陷 “Successfully apporved quote”）与 Quote 删除清理、Invoice Mark Paid 自动生成 Payment 及删除 Payment 后的状态/余额回退、Invoice 行项金额/数量与状态流转、Clients 创建/搜索/删除、Products 创建/删除、Settings/Reports 结构等；仍缺 Expenses 写入、发票税额/折扣、部分支付、Product 带入发票行项、客户端 Archive/Restore、Quote→Invoice 转换的深度验证。
- 清理：首轮 discovery 创建的自建数据（客户 0097/0098、产品、发票 #0049）全部 Delete/Purge 确认清理；第二轮发现软删客户 0099 在 Deleted 视图 Purge 不可达（站点行为差异），如实记录为 partial；在用例侧仍要求每条写入用例带清理步骤与清理后断言。

### 第四轮通用优化（2026-12-22）

- Discovery：所有有列表数据/创建入口的主要实体至少完成 create → read → cleanup 冒烟（完整金额/状态/转换验证集中在最重要的 3–6 个实体）；Actions/“...”菜单中跨实体创建/转换入口（New X / Convert / Clone）默认点开验证预填/生成链；可逆生命周期动作（Archive/Restore 等）验证正向与恢复；折叠/高级金额字段（Tax/Discount/Shipping 等）展开验证；规划前通用覆盖自检与最多 3 次 discovery 聚焦补探索。
- 可靠性：Orchestrator 对 malformed/未返回 Brief 的子 Agent 结果重试；规划请求结束前必须有 planner 提案；Brief 上限 48k/60/80/40；跨轮次自建数据所有权按会话持久化。

### 第五轮通用优化（2026-12-22）

- Discovery 对所有主要可写实体做 create→read→cleanup 冒烟；Planner 行为矩阵与 Coverage Reviewer `behaviorCoverage` 审计闭环；修复 `list_test_cases` 在首次 apply 前看不到待审提案、分类名大小写重复、Brief 合并覆盖已有事实等问题。
- 验收（workspace Generic Bench 727455 / project 921100f7）：35 条用例，覆盖 Expense、Mark Invoice Paid/Sent、Quote Convert To Invoice、Invoice Archive/Restore 等；仍缺税额/折扣、部分支付、Product 行项目预填、Quote Approve 文案精确拼写、Client Archive/Restore。

### 第六~九轮通用优化与发现（2026-12-22 ~ 2026-12-23）

- Evidence Brief 新增确定性 breadth 提示 `BehaviorGaps`（缺失行为 kind / shallowAreas / coverage 未 covered 区域），并调整 digest 优先级：先输出 Coverage / Behaviors / BehaviorGaps / Unverified（planner_probe 优先），再输出事实样例；`save_evidence_brief` 返回值附带 `behaviorGaps` 与继续探测提示。
- 委派依赖保护：`planner` 不可在 `discovery` 运行中并行调用，`coverage-reviewer` 不可在 `planner` 运行中并行调用；Orchestrator 在还有 discovery 次数时，遇到 `neededFrom=planner_probe` 的 unverified 或可安全验证的 coverage partial，先聚焦补探索再规划。
- Discovery 增加“广度优先于缺陷深挖”：疑似缺陷最多一次最小复核后记录并继续覆盖其他行为族；明确具体业务预期 vs 当前缺陷的用例写法（缺陷行为不应被写成期望结果，应断言合理预期并标注已知缺陷），Coverage Reviewer 同步检查。
- **关键根因修复（通用浏览器工具）**：早期用 DOM value setter + `input/change` 在部分 React 受控表单上未真正更新框架状态，造成“保存后值丢失/合计不重算/金额不显示”等误报。`typeBrowserRef` 与登录自动填充改为 CDP `Input.insertText`（真实信任文本输入 + focus/blur），并保留 DOM fallback。修复后同站点实测 Client 创建/编辑名称持久化、Product 价格持久化、Invoice 数量重算、税额/折扣精确合计、部分付款 $100 后 Balance/Paid to Date 联动、Quote Approve 拼写缺陷等均可正常验证。
- 沙箱/清理：发现并手工清理测试脚本产生的自建测试数据；`Google Chrome For Testing` 空闲进程按需清理。

### 当前验收方式与状态（2026-12-23）

- 后续验收录入改为通过 `browser-skill` 走 Reintest Web UI 端到端：打开 `http://172.30.2.108:36013` → 新建项目页输入原句 `帮我测试 https://react.invoicing.co/demo 这个示例项目` → 在 UI 中确认项目创建卡片 → 观察 测试生成 Agent 的探索/规划/待审提案。
- 待该 UI 验收会话完成后，再对照竞品 10 条基线逐项核对并继续下一轮通用优化。

### Web UI 端到端验收（browser-skill，2026-12-23）

按用户要求，验收改为使用 `browser-skill` 驱动 Reintest Web UI 完成真实端到端流程（创建项目 → 原句 prompt → UI 确认卡 → discovery/planner/coverage-reviewer → 计划面板待审提案），不再使用直连脚本作为验收入口。

- **UI 验收第 1 轮**（project `59bd0867-d8b7-470c-bd47-9d7570f3cb36`，session `d7c5fc7c-5175-4c83-8e8a-536d3ee877da`）：34 条待审用例，含税额计算（10% 免税/含税精确合计）、部分支付、Quote Mark Sent→Approve（拼写缺陷）→Convert To Invoice、Client/Product CRUD、Invoice 状态链与清理等；计划面板显示 34 条待审提案（含“仅应用/应用并运行”）。
- **UI 验收第 2 轮**（project `64d7d9cd-18d1-48b3-8994-b806c05b73d2`，session `556f626e-e900-4ce0-94eb-0a072ffa1fe1`，使用修复后的 Brief 合并、容量与 pass criterion 提示）：29 条待审用例，29 条均包含“通过标准（What counts as a pass）”，覆盖 Client 创建（含联系人/邮箱/账单地址）、Expense 创建/更新/Client Expenses tab、Invoice 税额与保存/编辑持久、Mark Paid 自动付款与删付款回退、部分付款 $250 后发票与 Client Standing 同步、Quote 审批拼写与 Convert To Invoice、PO/Project/Task 写入与清理；Brief 合并保留 85 facts / 65 behaviors 且无 ID 冲突。
- **通用修复**：Brief 合并改为始终 union 历史 facts/behaviors（修复聚焦补探索覆盖旧行为导致证据丢失）；Brief 上限提升至 64,000 字符 / 100 facts / 100 behaviors / 50 coverage；`typeBrowserRef` 与登录填充使用 CDP `Input.insertText`；点击 react-select/combobox 触发 pointer/mouse/focus 打开菜单；导航超时一次重试；planner/reviewer 要求每条用例包含可判定的“通过标准（What counts as a pass）”；discovery 要求代表性字段、税/折扣分别与组合验证、行项目 picker（含 Catalog/弹窗）预填验证及软删后的 Purge 清理。

### 竞品“What counts as a pass”调研

TestSprite 官方文档确认用例有顶层 `What counts as a pass` 字段（Edit Steps & Rerun）：运行判定以该字段为准而非步骤；步骤 action/assertion 只是证据，编辑步骤时必须同步更新 pass criterion。详见 `docs/optimization/testsprite-what-counts-as-a-pass.md`。

## 竞品录屏逐帧逆向结论（2026-12-23，录屏2026-12-23-生成用例.mov，约 17 分钟）

### 交互与界面
- 单会话聊天（Claude Opus 5.5，底部显示 token/credits），没有多 Agent 切换/调度面板；右侧 Three tabs：Setup / Exploration / Plan。
- 启动：用户输入“帮我测试 https://react.invoicing.co/demo 这个示例项目”后，Agent 先读取“项目 notes”，用 Ask 卡片一次问 4 个问题（登录方式 / 是否允许自建测试数据 / 优先覆盖模块 / 参考资料；均为推荐选项）；用户确认后右侧 Setup 页出现 Name/Type/Environment(Default URL)/Sources/Code/Docs 与 Create Project；顶部出现过 BrowserSkill 调试提示。
- 创建项目后 Agent 先写探索笔记骨架（App / Sign-in / User conventions / What counts as correct / Flows explored / Open questions / Uncovered），保存到 `/brain/notes.md`，UI 右侧 Exploration 页下方实时渲染为 “Exploration Notes”，顶部统计 “N steps · M files read”。
- 探索时右上方有带浏览器地址栏与 `Live` 标记的实时浏览器窗口（测试站点页面上可见），左侧聊天展示工具调用流：`Using the browser...`、`Running a command`、读取截图 `d10.png` 等；探索过程约 91 steps / 48 files read。
- 探索使用 BrowserSkill（日志中出现 Playwright Python 堆栈、`pg.get_by_role(...)`、截图文件 d*.png 读取）；不是纯 API，Agent 自己看截图/页面并执行命令。
- 探索中 Agent 频繁更新 `/brain/notes.md`（包含精确观察、编号后的 flows、缺陷候选、未覆盖/不确定预期）。
- 探索结束：Agent 先在聊天输出“探索中发现的问题 / 用例清单（High/Medium/未覆盖/两个不确定预期）/ 需要你定一下…”，并向用户确认（例如产品默认数量是否算缺陷）。
- 生成阶段：Agent 用工具逐个写 Markdown 文件 `/project/test-cases/<CASE-KEY>.md`（YAML frontmatter: priority、category；H1 标题；一段自然语言描述/验收标准含 Cleanup；编号 Steps 每步标 `action` 或 `assertion`），并出现 “Updating test case … / File created: …” 工具流；最后 “Saving test cases to TestSprite Waiting for your OK” 与“11 changes to the Test Plan”审核卡片（Reject / Apply Only / Apply and Run 11 Tests）。
- 最终 Plan tab 按 use case 分组显示 11 条用例：Clients 1、Invoices 3、Payments 3、Products 2、Quotes 1、Reports 1；每条有优先级图标、标题、New 标记与步骤数；顶部 `Apply Only` / `Apply and Run 11 Tests`。

### 最终 11 条用例
1. Clients — Create a client and find it in the Clients list (9 steps)
2. Invoices — Invoice totals with two line items and a percent discount (20)
3. Invoices — Mark a draft invoice as sent (17)
4. Invoices — Leaving an Invoice with unsaved changes warns before discarding (18)
5. Payments — Deleting a payment restores the invoice balance (20)
6. Payments — Paying the full balance marks the invoice paid (19)
7. Payments — A partial payment updates the invoice, the payments list and the client balance (27)
8. Products — Picking a product on an invoice fills in its details (14)
9. Products — Create a product and find it in the Products list (7)
10. Quotes — Convert a quote to an invoice (18)
11. Reports — The invoice report shows a client's invoice with correct amounts (16)

### 后台逻辑反推与 Reintest 对齐
- 竞品是 **单 Agent + 工具 + skills/命令循环**：同一上下文持续探索/看截图/更新 notes/写用例文件，没有证据 Brief 多 Agent 交接；状态与产物是文件系统（notes.md、test-cases/*.md、code/docs sources），服务端再索引成 UI 的 Exploration/Plan 数据。
- Reintest 已开始对齐：orchestrator 改为单一 测试生成 Agent（直接持有 browser、write_exploration_notes、save_evidence_brief、create/update_test_cases、get_coverage_snapshot 等工具，绑定 exploration/case/audit skills）；普通 turn 关闭 specialist delegation；探索面板新增实时 Exploration Notes 卡片与 CDP Page.startScreencast 直播帧/Live 标记/鼠标点击点；保留 Evidence Brief 作为结构化行为证据/覆盖闭环与安全写入清理校验。后续继续对齐用例文件导出、Per-case category/pass criteria 展示与 11 条用例质量。
