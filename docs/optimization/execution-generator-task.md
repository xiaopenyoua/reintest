# 优化专项 002：Execution Agent 调度 Generator 任务

- **状态**：待研究 / 持续补充
- **建立日期**：2026-12-17
- **关联专项**：`docs/optimization/planner-case-relationships.md`（Planner 关系建模 → 调度分组）
- **涉及模块**：Execution Agent、Generator 任务、脚本复用与失效、脚本生成/验证、错误分类、子任务并发、运行调度 UI

## 1. 专项研究目标

研究一个 Execution Agent / Generator 任务在处理一组自然语言用例时，如何同时优化**质量**与**速度**：

1. 哪些用例需要重新生成脚本，哪些可以复用旧脚本，哪些只需要验证，哪些可以增量修复；
2. 当自然语言用例发生编辑时，如何判断已有脚本是否仍然适配；
3. 当一个 Generator 任务负责的用例太多时，如何拆成多个子 Generator 任务并行处理；
4. 如何快速验证脚本存在编码错误，以及如何区分：
   - 脚本本身写错了；
   - 元素定位/产品页面变了；
   - 产品真的存在缺陷；
   - 环境、账号、数据或前置条件有问题；
5. 验证结果如何反过来影响脚本状态、复用策略、修复流程和执行调度。

核心问题是：

> 给定一组自然语言用例及其已有脚本产物，Execution Agent 应如何为每条用例选择最优处理路径（复用 / 仅验证 / 增量修改 / 重新生成 / 人工介入），并组织 Generator 任务高效完成？

---

## 2. 当前实现事实

### 2.1 脚本生成与复用

- `backend/agent/src/agents/codegen.ts` 中 `generateScriptsForGroup` 按分组遍历用例；
- 每条用例判断是否复用旧脚本：

```ts
const reusable =
  item.hasCode &&
  !input.force &&
  item.semanticHash !== null &&
  item.semanticHash === currentHash;
```

- `caseSemanticHash`（`packages/shared/src/test-case-hash.ts`）只对 `title + description + steps` 做 SHA-256；
- `priority / orderIndex / dependsOn / isolationScope / mutates / environment URL / credentials` 不进入 hash；
- 只要 `semanticHash` 相同且存在 `generatedCode`，就返回 `reused: true`，跳过模型生成；
- `semanticHash` 不一致时，当前会走完整重新生成，没有“增量修改脚本”路径。

### 2.2 当前验证流程

1. **静态校验** `script-writer.ts`：
   - `validPython`：调用 `python3 -c "import ast; ast.parse(...)"`，只检查语法；
   - `validateStructure`：
     - 禁止 `wait_for_timeout / networkidle / time.sleep / asyncio.sleep / sync_api / pytest / .or_()` 等；
     - 检查 `run_test`、`asyncio.run`、Playwright async import、`expect`、`finally context.close`；
     - 检查 `@@ts-step` 锚点数量、索引、action/assertion 类型；
     - 检查 action step 是否存在语义 locator 或 `page.goto`；
     - 检查 `${BASE_URL}` / `${TEST_USERNAME}` 等占位符。
2. **保存脚本** `persistGeneratedCode`：通过 `save_test_code` 工具写入 `test_cases.generated_code`；
3. **实跑校验** `verifyGeneratedScript`：
   - 使用环境凭据启动 Python Playwright；
   - 真实打开页面运行脚本；
   - 失败后最多追加 2 次 `repair`（模型重写脚本 + 再次验证）；
4. **失败记录**：
   - `execution_case_results.failure_class / failure_signature / failure_error`；
   - 代码层存在 `packages/shared/src/heal.ts` 的确定性失败分类；失败修复不再路由到独立 Healer Agent，而是走 healMode 由主 Agent 同一循环处理（先读运行证据/复现，再 `update_test_cases` 提案，必要时 `save_test_code`）；
   - 当前 `test_cases.code_validation_error` 字段没有被用作主要状态存储（数据库当前 applied cases 184 条：105 有代码、79 无代码、0 条记录 code_validation_error）。

### 2.3 当前并发模型

- 一个执行分组对应一个 `codegen.run` 任务；
- 每个分组内部由 `generateScriptsForGroup` 创建最多 `CODGEN_CASE_CONCURRENCY`（默认 3，最大 4）个并发 case worker；
- 分组间由 `CODEGEN_CONCURRENCY`（默认 6，最大 8）控制，本质是队列 Worker 池，不是每个分组启动一个独立 Agent session；
- 脚本生成完成后由固定程序入队 `execution.chain`，Runner 执行链内用例顺序执行。

---

## 3. 核心研究点一：用例与脚本的状态模型

需要先把“用例当前是什么状态”显式建模，而不是只用 `generated_code is null / not null` 判断。

### 3.1 建议的脚本产物状态

```text
missing              自然语言用例存在，但没有任何脚本
drafting             正在生成脚本
generated_unverified 已生成，但尚未通过完整验证
validated            已通过静态校验 + 实跑校验
stale_definition     自然语言定义已变化，旧脚本可能不再适配
stale_environment    环境/应用版本/账号变化，旧脚本需要重新验证
manual_modified      脚本被人工或其他流程修改，需要重新校验/确认
validation_failed    验证失败（需要进一步区分失败原因）
```

### 3.2 需要记录的元数据

- 自然语言定义 hash：`caseSemanticHash`（title/description/steps）；
- 结构性 hash / step hash：用于比较步骤增删、顺序、类型变化；
- 脚本 hash：`generated_code` 的 checksum，用来检测脚本是否被修改；
- 最后一次验证信息：
  - 验证时间；
  - 验证环境（baseUrl / environmentId / app commit/version）；
  - 验证结果（passed / failed / skipped）；
  - 失败分类与错误签名；
- 生成来源：模型、生成时间、修复轮次、是否复用；
- 兼容性判断结果：`reuse / validate_only / patch / regenerate`。

> 这也可以同时解决执行快照、关系变更、环境变更后的脚本失效判断问题。

---

## 4. 核心研究点二：自然语言用例与脚本的匹配策略

按“是否已有脚本 + 自然语言 / 脚本是否变化”建立决策矩阵。

### 情况 A：自然语言用例没有脚本

- 走完整生成链路：
  `页面取证 → 写代码 → 静态校验 → 保存 → 实跑验证 → 修复循环`
- 研究点：
  - 是否可以先做轻量静态/编译检查，减少无效浏览器验证；
  - 无测试凭据/环境不可用时，是否保存为 `generated_unverified` 而不是直接判定失败；
  - 是否需要先根据用例类型选择生成策略（登录态 / 未登录态 / 只读 / 写操作）。

### 情况 B：有脚本，自然语言和脚本都没变

- 当前路径：`semanticHash` 相同 → 直接复用；
- 研究点：
  - 纯复用最省时间，但脚本可能已经因环境、页面版本、账号状态过期；
  - 是否需要“复用前快速验证（validate-only）”策略；
  - 在哪里缓存上一次验证结果，避免每次运行都重复完整验证。

### 情况 C：有脚本，自然语言没变，但脚本内容变了

可能来源：

- 人工编辑脚本；
- 其他流程直接修改 `generated_code`；
- 旧版本脚本被复制/恢复。

需要研究：

- 当前 `semanticHash` 只看自然语言，无法感知脚本变化；
- 引入 `codeHash`，检测脚本是否偏离“最后一次验证通过的版本”；
- 如果脚本被人工改过：
  - 标记 `manual_modified`；
  - 不自动覆盖人工脚本；
  - 触发静态校验 + 实跑验证；
  - 校验失败时决定“修复人工脚本”还是提示用户确认。

### 情况 D：有脚本，自然语言用例被编辑

这是最关键、最复杂的情况。不能简单地把所有编辑都当成“全量重新生成”，也不能随意复用。

建议先对自然语言变更做分级：

| 变更类型 | 示例 | 建议策略 |
|---|---|---|
| 无语义变化 | 空格、标点、措辞润色、优先级修改 | 保持复用；必要时 validate-only |
| 弱变化 | 标题/描述更清晰、补充说明、步骤文案同义改写 | 优先 `validate_only`；失败后再生成/修复 |
| 结构变化 | steps 增加/减少、顺序变化、action/assertion 类型变化 | 使用 `@@ts-step` 锚点对齐，尝试增量 patch；不兼容则重新生成 |
| 语义变化 | URL、按钮文案、预期结果、目标对象变化 | 重新生成；旧脚本标记 `stale_definition` |
| 描述与脚本不一致 | 自然语言说的操作和脚本实际操作不是同一个 | 检测到锚点/步骤语义不匹配，强制重新生成或进入人工 review |

研究关键：

1. **多级 hash**
   - `semanticHash`：当前完整语义 hash；
   - `structureHash`：只关注步骤数量、类型、顺序；
   - `assertionHash`：只关注断言步骤；
   - `title/description` 与 `steps` 分开，避免仅改描述就重写脚本。
2. **步骤与脚本锚点的对齐**
   - 脚本里已有 `# @@ts-step {i,type,action,selector,desc,input}`；
   - 可将新 steps 与旧 anchors 做 diff：
     - 删除/增加步骤 → 删除/补充对应代码段；
     - 修改步骤文本 → 判断 selector/action 是否仍匹配；
     - assertion 变化 → 只替换对应断言块。
3. **兼容性判定**
   - 先确定性规则，模型只用于少量模糊判断；
   - 判定结果写入状态，避免每次重复判断；
   - 若兼容性不确定，优先 `validate_only` 而不是直接重生成。
4. **避免“看似相同其实测错东西”**
   - 检查脚本中的 URL、locator、断言文本是否与自然语言中的关键实体一致；
   - 对于被大幅改写的步骤，不能仅凭字符串相似度复用；
   - 可记录 `mismatch` 证据并进入人工确认/重新生成。

### 情况 E：用例来自历史版本或没有 hash 的旧数据

- 当前保留旧脚本，补写 hash；
- 研究点：如何判断旧脚本是否可靠，是否强制做一次验证，如何标记历史 unknown 状态。

---

## 5. 核心研究点三：Generator 任务过大与多个子 Generator

### 5.1 问题

当前一个执行分组可能包含多条用例（真实数据中出现过 7、8 条用例同组）。

- 一个 `codegen.run` 任务内部虽然有 `CODGEN_CASE_CONCURRENCY=3` 的工作池，但任务本身只有一个 Generator 逻辑实例；
- 如果分组内用例很多：
  - 单任务耗时长，长尾明显；
  - 单任务失败影响整个分组的就绪时间；
  - 组内并发只能受单任务内部池限制；
  - 无法根据用例难度/失败重试动态调度。

### 5.2 需要研究的方向

1. **任务拆分粒度**
   - 按分组拆：当前模型；
   - 按组内子批次拆：一个大组拆成多个 `codegen` 子任务；
   - 按单用例拆：每个用例一个任务，调度最灵活但管理成本高；
   - 需要权衡：是否需要保留同组上下文共享、避免重复页面取证/项目记忆注入。

2. **Execution Agent 起多个 Generator 子任务**
   - Execution Agent 或将分组拆成 N 个 Generator 子任务（逻辑上多个 `Generator` 工作项）；
   - 研究是否要真正实例化多个 Pi Agent session / 子 Agent，还是保持轻量 writer worker + 调度任务；
   - 真正的多 Agent 能提供独立上下文、独立工具和更细进度，但成本高、启动慢；
   - 轻量 worker 适合高吞吐；需要权衡。

3. **并发与资源隔离**
   - 多个 Generator 并行时，实跑验证可能访问同一个应用、账号、数据；
   - 需要隔离：
     - 浏览器上下文 / 登录状态；
     - 测试数据前缀 / 时间戳 token；
     - 同一账号并发操作是否互相影响；
     - 对写操作的验证是否需要串行或使用独立环境；
   - 如果拆散同组用例，必须保证原本靠“同组串行”保护的数据安全。

4. **调度算法**
   - 优先级：首次生成 / 校验失败修复 / 定义变更重新生成；
   - 限流：全局 LLM 并发、每环境验证并发、每账号验证并发；
   - 公平性：避免大组一直占用名额；
   - 失败隔离：一个 Generator 子任务失败不影响其他子任务；
   - 超时、重试、取消和进度视图。

5. **需要对比的方案**
   - 方案 1：保持现有“分组级 Generator 任务 + 内部 case 并发”；
   - 方案 2：组内拆成多个 Generator 子任务，共享预计算上下文；
   - 方案 3：按用例执行状态动态生成“待办队列”，由 Execution Agent 调度多个 Generator worker；
   - 方案 4：混合策略：小分组建一个任务，大分组拆多任务。

---

## 6. 核心研究点四：如何快速验证脚本，以及区分失败原因

用户提出的关键区分：

1. **脚本编码本身写错**：例如把 `playwright` 写成 `platright`、变量名拼错、API 参数写错；
2. **脚本能运行但行为不对**：例如元素定位器选择错误、等待条件错误、断言写错；
3. **测试处理的项目本身有问题**：页面功能真实缺陷、接口返回错误、状态不符合预期；
4. **环境/数据/依赖问题**：登录失败、服务不可用、数据残留、网络超时。

### 6.1 分层验证体系

建议建立 4 层验证：

#### Level 0：静态代码检查（毫秒级，不启动浏览器）

- Python 语法检查（当前 `ast.parse`）；
- 导入/引用检查：未定义变量、未导入模块、错误属性/方法名；
- Playwright API allowlist / 禁止 API 检查；
- 结构锚点检查（当前 `validateStructure`）；
- 占位符检查；
- 可选的静态类型/lint（如 `pyright`/`ruff` 的轻量规则）；
- 结果：能捕获 `platright` 这类拼写/导入/语法/结构错误，避免无意义启动浏览器。

#### Level 1：导入 + 冷启动检查（秒级）

- 在隔离 Python 环境中只导入脚本模块、解析函数，不执行业务流程；
- 验证 Playwright 依赖、`run_test`、锚点结构；
- 如果静态分析无法确定某个 API 是否存在，可通过轻量 inspect 检查模块符号。

#### Level 2：受控冒烟验证（秒级到十几秒）

- 启动浏览器、打开目标页面、检查登录状态；
- 只执行脚本的前置步骤/关键定位器检查；
- 限制时间、数据写入、截图/DOM 证据；
- 适合判断“脚本能否在真实环境启动并找到关键元素”。

#### Level 3：完整实跑验证（当前 `verifyGeneratedScript`）

- 真实执行完整脚本和断言；
- 保存 trace/截图/HTML/步骤结果；
- 失败时进入确定性失败分类和脚本修复循环；
- 注意：完整验证可能修改业务数据，需要隔离、清理和并发控制。

### 6.2 失败分类矩阵

| 失败类型 | 典型错误 | 应该走的路径 |
|---|---|---|
| 脚本编码错误 | SyntaxError、ImportError、NameError、AttributeError、拼写错误、错误 Playwright API | 归为 `script_issue` / `generation_error`，直接修复或重新生成脚本 |
| 结构/锚点错误 | 缺少 `@@ts-step`、锚点数量不匹配、断言位置错误 | 脚本结构修复或重新生成 |
| 选择器/定位器问题 | `strict mode violation`、`locator not found`、`to_be_visible` 超时 | 先判断页面是否仍存在目标；可能脚本过期或 UI 变化 |
| 等待/时序问题 | 元素尚未渲染、流程跳转未完成、偶发超时 | 增加合理等待/重试，或标记 `likely_flaky` |
| 断言不匹配 | 元素存在但文本/状态不符合预期 | 区分产品缺陷、需求变更、用例预期错误；不能直接削弱断言 |
| 环境/基础设施 | 浏览器启动失败、登录失败、网络/服务 5xx、证书问题 | `environment_issue`，不要归为脚本重写 |
| 数据/前置条件 | 依赖数据不存在、数据残留冲突、账号无权限 | 检查数据准备、隔离、依赖关系 |
| 用例意图/歧义 | 脚本和自然语言描述不一致、步骤自相矛盾 | 回到主 Agent 循环用 `update_test_cases` 修订自然语言用例或人工确认 |

### 6.3 如何避免“把产品缺陷误判为脚本问题”

这是质量上的关键研究点：

- 失败后不能只把错误堆栈丢给模型说“修脚本”；
- 需要结合：
  - 断言内容与自然语言用例是否一致；
  - 页面当前真实 DOM/文本/状态；
  - 历史相同用例/相似用例结果；
  - 是否多个用例在同一功能点同时失败；
  - 失败是否与产品代码/接口返回错误一致；
- 确定性分类优先，LLM 只做补充判断；
- 若归类为 `product_defect` 或 `case_intent`，不进入脚本修复，而是由主 Agent 在 heal 循环内读证据/复现后经 `update_test_cases` 提交用例修订提案，或交用户确认；
- 记录每次验证证据，避免重复验证和重复消耗模型调用。

### 6.4 脚本验证状态如何持久化

当前 `execution_case_results` 保存运行失败信息，但 `test_cases` 缺少完整的验证状态字段。建议评估：

- `script_status`（missing / unverified / validated / stale / failed）
- `last_validated_at`
- `last_validation_result`
- `last_validation_error_class`
- `last_validation_environment_fingerprint`
- `code_hash` / `definition_hash`
- `validation_evidence_artifact_id`

让调度器可以快速决定：
- 直接复用已验证脚本；
- 环境变化后只做 validate-only；
- 定义变化后先判断兼容性；
- 失败脚本是否进入修复队列。

---

## 7. 核心研究点五：与 `codegen.run`、关系数据的同步

结合专项 001 的关系数据变化，需要建立完整生命周期：

```text
自然语言用例定义
  ├─ semanticHash 变化 → 脚本是否需要重新生成/验证？
  ├─ relationshipHash 变化 → 只影响调度分组，不强制重生成脚本
  └─ execution 快照 → codegen.run 必须读取本次执行的用例/关系快照
```

需要研究/落地：

1. `codegen.run` 应携带本次执行绑定的 `planVersionId` 与关系快照，不能读取“运行时最新的 active plan”；
2. 关系变化只重新计算分组、chainId、执行顺序，复用仍由脚本语义 hash 判断；
3. 自然语言编辑后，明确采用：
   - 保留旧脚本为候选；
   - 先做兼容性判断（reuse / validate-only / patch / regenerate）；
   - 把判断结果写入脚本状态与运行调度 UI；
4. 验证状态与执行快照的关系：
   - 同一脚本在不同 environment 下的验证结果应区分；
   - 环境变化时标记 `stale_environment` 并只做必要验证。

---

## 8. 探索性实验计划

### 实验 1：脚本与自然语言变更分类实验

- 收集历史 plan versions 中同 caseKey 的 `title/description/steps` 变更样本；
- 对比 `semanticHash` 变化、步骤增删、断言变化、脚本是否仍可用；
- 验证“多级 hash + 兼容性规则”能否减少无意义重生成；
- 指标：
  - 重生成次数下降比例；
  - 复用/验证后通过率；
  - 由错误复用导致验证失败的比例。

### 实验 2：静态验证能力实验

- 对历史失败脚本注入/收集真实编码错误（拼写、导入、API、结构错误）；
- 评估 AST/静态规则能在进入浏览器验证前拦截多少比例；
- 指标：
  - 编码错误提前拦截率；
  - 误报率；
  - 节省的浏览器验证时间。

### 实验 3：失败原因分类实验

- 取历史 `execution_case_results` 失败样本，按错误签名和证据分类；
- 对比确定性分类与人工标注；
- 指标：
  - `script_issue / product_defect / environment_issue / case_intent` 分类准确率；
  - 误把产品缺陷交给脚本修复的比例；
  - 重复修复轮次。

### 实验 4：Generator 子任务拆分实验

- 对同一分组分别采用：
  - 当前单任务 + 内部并发 3；
  - 拆成多个 Generator 子任务；
- 对比：
  - 总耗时、长尾耗时；
  - LLM 调用量；
  - 页面取证/验证冲突率；
  - 脚本成功率、验证失败率；
  - 资源占用（浏览器、CPU、LLM QPS）。

### 实验 5：复用/验证策略速度对比

针对“有脚本”的三种主要情况：
- 直接复用；
- validate-only；
- patch/regenerate。

比较端到端时间、成功率、误用旧脚本风险。

---

## 9. 后续建议的研究顺序

1. **先定义脚本产物状态模型和多级 hash**
   - 这是复用、增量修改、验证状态、UI 展示的基础；
2. **再做 Level 0 静态验证增强**
   - 投入小、收益快，能立刻减少无效浏览器验证；
3. **再做自然语言变更分类与增量修复**
   - 解决“内容变了但变化不大”的核心体验；
4. **再做失败原因分类与验证状态持久化**
   - 避免把产品缺陷、环境问题当成脚本问题；
5. **最后评估 Generator 多子任务/拆分调度**
   - 需要建立在前面的状态模型、隔离和并发实验数据之上。

---

## 9.1 2026-12-21 落地记录

按本文研究点落地了脚本状态模型、验证缓存/复用/增量/重生成决策矩阵、失败现场取证校验 harness、确定性失败族、诊断持久化、Healer 收敛与重复修复熔断；与竞品 TestSprite 的对比、多方案实验和验收结果见 `docs/optimization/competitor-testsprite-and-schemes.md` 与 `docs/optimization/acceptance-20261221.md`。

## 10. 相关文件速查

| 主题 | 文件 |
|---|---|
| 脚本生成、复用、修复循环 | `backend/agent/src/agents/codegen.ts` |
| 脚本提示词与静态校验 | `backend/agent/src/agents/script-writer.ts` |
| 实跑脚本验证 | `backend/agent/src/script-verify.ts` |
| 用例语义 hash | `packages/shared/src/test-case-hash.ts` |
| 保存脚本工具 | `backend/agent/src/tools.ts` |
| 执行链队列/Runner | `backend/agent/src/worker.ts`、`backend/runner/src/worker.ts` |
| 失败分类与 heal 循环（healMode，主 Agent 同一循环处理） | `packages/shared/src/heal.ts`、`backend/agent/src/heal.ts` |
| 计划版本/用例更新 | `backend/api/src/routes/projects.ts` |
| 运行调度 UI | `frontend/src/components/RunDispatchView.tsx` |
