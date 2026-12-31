# 优化专项 001：Planner 用例关系建模

> 说明：2026-12-30 架构升级后，关系字段由主 Agent（orchestrator）经 `create_test_cases` 产出，原文中 Planner/propose_test_plan 字样按此理解。

- **状态**：持续研究中，后续补充
- **建立日期**：2026-12-17
- **涉及模块**：Planner 提示词、计划数据结构、调度分组、执行队列、运行调度 UI

## 1. 这个专项研究什么

研究 Planner 在生成自然语言用例时，如何准确描述用例之间的：

- 依赖关系 `dependsOn`
- 共享写入资源 `mutates`
- 隔离范围 `isolationScope`
- 执行顺序 `orderIndex`

以及这些关系如何被运行时调度器转换成并行分组、Generator 任务和 Runner 执行顺序。

一句话：

> Planner 定义用例关系，调度程序根据这些关系决定“哪些用例可以并行、哪些必须串行”。关系建模越准确，并行效率和执行正确性越高。

## 2. 当前实现事实

### 2.1 Planner 输出

Planner 通过自然语言用例的 `runSettings` 表达关系：

- `dependsOn`：显式依赖的 caseKey 列表
- `mutates`：会修改的资源族
- `isolationScope`：隔离范围，例如 `auth`
- `orderIndex`：组内计划顺序

定义位置：

- 由 orchestrator 经 `create_test_cases` 工具输出（`backend/agent/src/tools.ts`），持久化到 `test_cases.run_settings`
- 工具参数定义在 `packages/shared/src/agent-tools.ts`；提示词在 `packages/shared/src/agent-defaults.ts` 的 orchestrator soul 中

### 2.2 运行时分组

点击“运行测试”后，由后端确定性计算，不再让 LLM 临场分堆：

- `backend/api/src/scheduling.ts`
  - `buildExecutionChains`
  - `classifyExecutionClasses`
- `backend/api/src/run-dispatch.ts`
  - `dispatchCasesWithCodegen`

当前规则：

1. 显式 `dependsOn` 形成顺序边；
2. 写入同一 `mutates` 资源族的用例按 `orderIndex` 串行并归入同一执行组；
3. 互相独立、资源不冲突的用例形成不同执行组；
4. `auth` 前置关系只作为顺序约束，不把大量用例绑成一个大组；
5. 没有显式 `mutates` 时，调度器通过写操作动词和资源关键词做兜底推断（`WRITE_VERB` / `RESOURCE_WORDS`）。

### 2.3 并行队列

- 每个执行组生成一个 `codegen.run` 任务；
- Worker 池并发由 `CODEGEN_CONCURRENCY` 控制，默认 `6`，最大 `8`；
- 每个 Generator 分组内部按 `CODGEN_CASE_CONCURRENCY` 并发生成用例，默认 `3`，最大 `4`；
- 组内全部脚本就绪后进入 `execution.chain`，由 Runner 执行。

> 注意：当前执行平面是“Execution Agent 调度 Generator 分组任务”的逻辑模型，底层 codegen 使用直接 writer + Generator 配置（soul/model/skill），不是每个分组启动独立 Pi Agent session。

### 2.4 运行调度 UI

`frontend/src/components/RunDispatchView.tsx`：

- 顶部展示 Execution Agent / Generator / Runner 调度总览；
- 每张 Generator 卡片对应一个执行分组；
- 每行用例显示 caseKey、阶段轨迹（取证 → 写代码 → 保存 → 验证 → 修复 → 再次验证）和失败原因。

## 3. 当前风险与待研究问题

### 3.1 Planner 关系标注准确性

- [ ] Planner 是否稳定输出 `dependsOn / mutates / isolationScope / orderIndex`，是否存在遗漏？
- [ ] 自然语言描述隐含的共享状态是否会被漏判？例如全局设置、用户会话、回收站、排序规则、唯一性约束。
- [ ] `isolationScope: "auth"` 的判定标准是否清晰？哪些用例应共享登录状态，哪些需要全新未登录上下文？
- [ ] 中英文混排 UI 文案是否影响写操作和资源关键词识别？
- [ ] Planner 生成的 `mutates` 资源族命名是否需要统一词表/枚举，避免同一资源被写成多个名字。

### 3.2 调度器兜底推断

- [ ] `WRITE_VERB` 和 `RESOURCE_WORDS` 只是启发式兜底，是否应该优先依赖结构化标注，并对缺失标注给出告警？
- [ ] 写资源族词表覆盖面是否足够？当前仅覆盖 clients/invoices/payments/quotes/expenses/tasks/products/vendors/projects/users。
- [ ] 兜底推断是否会把只读用例误判为写用例，降低并行度？
- [ ] 资源冲突检测是否支持跨组、多资源、读多写少等场景？

### 3.3 依赖图与分组边界

- [ ] `dependsOn` 中存在不存在的 caseKey、跨计划引用、循环依赖时如何处理？
- [ ] `orderIndex` 相同或缺失时排序是否稳定？
- [ ] `groupKey` 当前取 `cases[0].categorySlug ?? "default"`，多个独立分组可能得到相同 groupKey，是否影响 UI 识别或调试？
- [ ] `authPrerequisite` 正则判断是否覆盖实际 caseKey 命名，是否存在漏判/误判？

### 3.4 计划应用与验证

- [ ] 在 `create_test_cases` / 闸门校验（`gateTestDesignToolCall`），是否应该校验关系字段的合法性和引用完整性？
- [ ] Planner 提案时是否可以附带“哪些用例可以并行、哪些必须串行”的可读摘要，让用户审阅？
- [ ] 关系校验失败的提示应该放在计划审阅卡还是运行调度页？

### 3.5 并行度与调度效果

- [ ] 当前默认 `CODEGEN_CONCURRENCY=6`、`CODGEN_CASE_CONCURRENCY=3` 的取值是否需要基于实际运行数据调整？
- [ ] 分组粒度是否过细（大量只有 1 条用例的分组）或过粗（大组内串行）？
- [ ] 是否需要在运行调度页展示每个分组的并行收益/等待原因？
- [ ] 用户手动修改 plan 后，关系元数据是否同步更新？

## 4. 后续优化记录

| 日期 | 优化点 | 结论/改动 | 验证方式 |
|---|---|---|---|
| 2026-12-17 | 建立专项记录 | 先固化当前实现事实与待研究问题 | 代码核对 + 现有调度说明 |
| 2026-12-21 | 多提案合并 + 关系契约校验 + 全局 orderIndex + planVersionId 快照 | 见 `docs/optimization/competitor-testsprite-and-schemes.md` 第 3.1 节与第 4 节代码清单 | `pnpm check:agents`、typecheck、22 项目自动化验收（`docs/optimization/acceptance-20261221.md`） |

## 5. 相关文件速查

| 主题 | 文件 |
|---|---|
| Planner 提示词/关系字段说明 | `packages/shared/src/agent-defaults.ts` |
| 工具参数/计划提案 | `packages/shared/src/agent-tools.ts`、`backend/agent/src/tools.ts` |
| 调度分组核心 | `backend/api/src/scheduling.ts` |
| 执行派发 | `backend/api/src/run-dispatch.ts` |
| Generator 并发与阶段 | `backend/agent/src/agents/codegen.ts` |
| Codegen Worker 并发 | `backend/agent/src/worker.ts` |
| 运行调度 UI | `frontend/src/components/RunDispatchView.tsx` |

## 6. 研究专题 1：如何整理关系、整理什么关系、关系变化如何同步 codegen.run

### 6.1 研究方向

本专题的目标不是单纯“让分组更多”，而是同时优化两个目标：

- **质量**：不把会互相污染状态、存在真实依赖的用例并行执行；顺序、依赖、资源写冲突始终正确；调度结果可解释、可复现。
- **速度**：在保证质量的前提下，尽量减少不必要的串行；脚本生成和验证可以合理并发；关系变化不应导致无意义的重新生成。

```text
Planner 关系数据
   └─ 决定调度分组（依赖、资源冲突、隔离）
        └─ 决定 codegen.run 的分组、chainId、并发槽位
             └─ 决定 Runner 的并行/串行执行顺序
```

因此关系字段不是“附属元数据”，而是**生成调度和运行调度的共同上游契约**。

### 6.2 应该整理哪些关系

#### 当前已有字段

- `dependsOn`：硬依赖，必须等待前序用例完成（例如先创建书籍再编辑/删除同一本书）。
- `mutates`：会写入的资源族（例如 `books`、`pages`、`clients`、`invoices`）。
- `isolationScope`：隔离范围，当前主要使用 `"auth"` 表示改变登录/会话状态。
- `orderIndex`：计划内顺序。

#### 建议补充/明确的语义

1. **`dependsOn` 区分硬依赖与软前置**
   - 硬依赖：数据或状态必须由前序用例产生，必须进入同一执行约束链；
   - 软依赖/建议顺序：例如某个 seed 用例准备项目或环境，依赖方希望它先跑，但多个依赖方彼此之间可以并行。
   - 当前 `dependsOn` 会把“共同依赖一个 seed”的所有兄弟用例通过 union 合并进同一个链，造成过度串行。

2. **`mutates` 明确“声明为空”和“未知”**
   - 建议支持 `mutates: []` 表示“明确不写任何共享资源”，`mutates: null` 或缺省表示“尚未判断”；
   - 当前 Planner 总是输出 `mutates: []`，导致调度器的关键词兜底推断实际上不会触发；而如果对空数组强行兜底，又会把大量只读用例误判为写用例，过度串行。
   - 资源族名称需要统一词表或命名空间，例如 `books`、`pages`、`attachments`、`chat-messages`、`session`，避免同义名称导致冲突漏判。

3. **`isolationScope` 明确语义**
   - `auth`：改变共享登录/会话状态；
   - `fresh` / `logged_out`：要求全新未登录浏览器上下文；
   - `shared-data` / `none`：是否依赖或修改共享业务数据。
   - 需要明确：只依赖登录态但不改变登录态的用例，不应该一律与登录/登出用例串行；每个用例已有独立浏览器上下文。

4. **`orderIndex` 改为计划全局顺序**
   - 当前 `propose_test_plan` 使用每个 `useCase` 内部的 `caseIndex`，多个 useCase 都从 0 开始，导致同一计划大量重复 `orderIndex`；
   - 建议由提案工具生成全局单调递增顺序，或提供稳定 `planOrder` / `tieBreaker`（不能依赖 caseKey 字典序表达业务顺序）。

5. **后续可研究的扩展关系**
   - `reads` / `sharedState`：是否读取某个共享数据集合（用于更精细的读写冲突和等待条件）；
   - `resourceScope` / `dataNamespace`：用例是否使用独立数据前缀、独立账号、独立会话；
   - `cleanup` / `destructive`：是否需要破坏性数据清理，避免并行清理互相影响；
   - `requiresLogin` / `startsLoggedOut`：显式表达起始会话状态，减少 auth 正则和 caseKey 启发式判断。

### 6.3 如何整理这些关系

#### Orchestrator 侧

建议把关系整理拆成两个清晰动作：

1. **生成用例**：先产出自然语言用例（title / description / steps / priority）。
2. **关系分析**：在调用 `create_test_cases` 前，对整份提案统一分析并输出关系字段：
   - 找出共享实体、共享数据族、登录会话、破坏性操作；
   - 为需要前序状态的用例写 `dependsOn`；
   - 为写操作用例写 `mutates`；
   - 为登录/登出/会话用例写 `isolationScope`；
   - 为所有用例生成基于整份计划的稳定顺序。

实现建议：

- 在 orchestrator soul / `natural-language-test-cases` Skill 中给出明确的关系定义、正反例和资源词表；
- `create_test_cases` 增加关系校验与规范化：
  - `dependsOn` 不能自引用、不能引用不存在的 caseKey、不能形成环；
  - `mutates` 去重、统一小写、映射到标准资源名；
  - `isolationScope` 使用枚举，而不是任意字符串；
  - 返回关系摘要，让计划审阅卡能展示“本计划将分成 N 组并行/串行执行”；
- 如果需要更强质量，可由 orchestrator 在提交提案前执行一次只读“关系审阅”步骤（可结合 `coverage-audit` skill），专门检查遗漏的共享状态和过度依赖。

#### 调度器侧

- 将“硬依赖”和“软前置”分开计算：
  - 当前所有 `dependsOn` 都参与 union；如果多个用例共同依赖同一个 seed，会把兄弟用例绑成一个长链；
  - 可以改为 DAG 依赖调度：seed 完成后，兄弟用例彼此可以并行，而不是整个组件强制串行。
- 资源冲突按“资源族 + 写入用例顺序”建边，避免把所有写同一资源的用例合并成不可并行的长组；
- 保留确定性 tie-break，并输出可解释的调度原因（为什么这些用例被串行、为什么这些分组可并行）。

### 6.4 Planner 关系数据变化时，如何同步调整 codegen.run

#### 当前链路

```text
create_test_cases 生成新 plan version
  └─ 用户 apply 后 activeVersion 切换
       └─ 下一次 dispatchCasesWithCodegen / plan/apply 读取 activeVersion
            └─ classifyExecutionClasses 计算 classes
                 └─ 每个 class 发送一个 codegen.run job
                      └─ job payload 带 groupKey / chainId / classMeta / cases
```

#### 当前同步风险（需要在后续实现中重点处理）

1. **codegen.run 入队后不会自动感知关系变化**
   - `codegen.run` 的 `groupKey / chainId / classMeta / cases` 是派发时的快照；
   - 如果计划在任务排队或运行中更新，已有 job 不会重新计算分组和顺序。

2. **codegen 执行时读取的是“当前 active plan”，而不是执行快照**
   - `backend/agent/src/agents/codegen.ts` 的 `loadCaseContext` 按 `plans.activeVersion` 查询用例 steps；
   - `executions` 表没有 `plan_version_id` 字段；
   - 如果 run 派发后、codegen job 开始前用户 apply 了新计划版本，旧 job 可能拿到新版本的用例内容，但 group/chain 仍是旧版本关系，产生不一致。

3. **关系变化不应导致脚本无意义重生成**
   - `caseSemanticHash` 已刻意排除 `dependsOn / mutates / isolationScope / orderIndex`；
   - 这对速度是正确的：关系变化时生成的 Playwright 脚本可以复用；
   - 但调度元数据（分组、chainId、并行度、执行先后）必须重新计算，不能因为脚本复用而沿用旧关系。

4. **groupKey / chainId 的稳定性和可追踪性**
   - 当前 `groupKey` 取组件首个用例的 `categorySlug`，多个独立分组可能得到相同 `groupKey`；`chainId` 由执行 ID + 组序号生成；
   - 关系变化导致分组变化后，需要保证新的调度分组有稳定的可解释 ID 和变更记录。

#### 建议的同步方案

1. **执行快照化（首要）**
   - 在 `executions` 上增加 `plan_version_id`，或在 `executions.stats.schedulingSnapshot` 保存本次执行使用的 `planVersionId + relationHash + classes + caseKey -> 关系元数据`；
   - 派发 `codegen.run` 时把 `planVersionId` 一并传入；
   - `generateScriptsForGroup` / `loadCaseContext` 按 job 的 `planVersionId` 读取用例，而不是读取当前 active version。

2. **区分两种 Hash**
   - `semanticHash`：title / description / steps；变化才重新生成脚本；
   - `relationshipHash` / `schedulingHash`：`dependsOn + mutates + isolationScope + orderIndex`；变化只重新计算调度分组和 `codegen.run` 元数据，不强制清空 `generated_code`。

3. **计划应用时的同步策略**
   - **运行中 / 已派发的执行**：保持其调度快照不漂移，UI 标记“基于旧计划版本”；
   - **尚未开始执行的新运行**：使用最新 active version 的关系重新分组；
   - **用户手动改关系字段**：生成新的 plan version 或 relation revision，避免静默修改正在执行的快照；
   - 可选提供“重新调度当前运行”动作：创建新的 execution 或仅更新尚未开始的 codegen 分组。

4. **公开同步结果**
   - 运行调度页展示本次运行使用的 plan version / 关系快照来源；
   - 如果 active plan 已变化但当前执行仍使用旧快照，给出明确提示；
   - 调度日志记录每组是否因为依赖、资源冲突、auth 隔离而串行。

### 6.5 质量与速度的权衡

| 决策 | 质量收益 | 速度影响 |
|---|---|---|
| 更准确标注 `mutates` / `dependsOn` | 避免并行污染和偶发失败 | 准确标注可以释放真正独立用例并行，提升速度 |
| 过度保守地把同资源用例全部串行 | 最安全 | 大量无冲突用例被串行，速度变慢 |
| 使用关键词兜底推断 `mutates` | 补齐缺失字段 | 容易误判只读用例，导致过度串行 |
| 关系变化时复用脚本 | 不重复验证已通过的脚本 | 显著提升关系调整后的速度 |
| 执行快照化 | 运行结果与审阅计划一致，避免中途漂移 | 需要额外存储和版本管理 |
| 拆成 DAG 调度替代 union 长链 | 兄弟依赖可并行，减少长尾 | 调度器复杂度上升，需要充分测试 |

### 6.6 首轮实验记录

**实验日期**：2026-12-17  
**数据来源**：数据库中外层 applied plan 的 5 个项目，共 106 条用例  
**实验方法**：使用真实 `classifyExecutionClasses`（`backend/api/src/scheduling.ts`）计算当前分组；同时模拟“当 `mutates` 为空数组时也启用关键词兜底”的分组结果，对比质量/速度差异。

| 项目 | 用例数 | 当前分组数 | 最大组用例数 | 重复 orderIndex 数 | 模拟兜底后分组数 | 模拟兜底后最大组 |
|---|---:|---:|---:|---:|---:|---:|
| Invoice Ninja 全站测试 | 22 | 21 | 2 | 13 | 13 | 8 |
| BookStack | 15 | 12 | 3 | 11 | 12 | 3 |
| Reintest 对话框稳定性 | 22 | 15 | 8 | 14 | 11 | 12 |
| 铁路开发测试平台 Reintest | 10 | 4 | 7 | 3 | 4 | 7 |
| [估测]临时项目 | 37 | 36 | 2 | 28 | 35 | 2 |

**实验发现**：

1. **大量分组是单用例组**
   - BookStack 15 条用例分成 12 组，很多是 1 条一组，说明当前关系标注总体较保守/稀疏；
   - 这意味着并行度较高，但也需要验证是否遗漏了共享状态冲突。

2. **`orderIndex` 存在明显重复**
   - 每个计划都有大量重复 `orderIndex`（最高 28/37），来源是 `propose_test_plan` 对每个 `useCase` 都从 `caseIndex = 0` 开始；
   - 结果：跨 useCase 的同一资源组内顺序依赖可能退化为 caseKey 字典序，而不是 Planner 期望顺序。

3. **关键词兜底影响巨大且可能过度合并**
   - 模拟对显式 `mutates: []` 启用兜底后，Invoice Ninja 从 21 组降到 13 组，Reintest 对话框稳定性从 15 组降到 11 组且最大组增大到 12；
   - 说明当前 `explicitMutates` 判断避免了很多误判，但也意味着 Planner 的空数组无法被兜底修正；后续应区分“明确无写”与“未知”。

4. **共同依赖 seed 会形成过大串行链**
   - Reintest 对话框稳定性存在 8 条用例的大组，多条用例共同依赖 `dialog-seed-project`；
   - 当前 union 逻辑会把共同依赖同一前置 seed 的兄弟用例并入同一 chain，而 `execution.chain` 对链内用例顺序执行；这类场景是后续 DAG 调度优化的重点候选。

5. **旧计划没有关系字段**
   - 两个历史项目 `runSettings` 为空，只能走调度器无显式关系路径；新版本计划才包含 `dependsOn / mutates / isolationScope / orderIndex`；
   - 说明关系字段需要兼容旧数据，并应提供迁移/缺省策略。

### 6.7 下一步实验与实现顺序建议

1. **先做关系数据契约与校验**（质量基础）
   - 全局 `orderIndex`；
   - `mutates` 明确 null/[]，统一资源词表；
   - `dependsOn` 引用与环校验；
   - 在计划审阅页展示并行分组预览。

2. **再做执行快照与关系版本**（同步基础）
   - execution 保存 `planVersionId` + `schedulingSnapshot` + `relationshipHash`；
   - codegen 按快照读取用例；
   - active plan 变化时区分“旧运行快照”和“新运行分组”。

3. **再做调度算法优化**（速度/质量提升）
   - 评估 DAG 依赖调度替代 union 长链；
   - 评估软依赖/seed 前置与兄弟用例并行；
   - 评估资源族冲突的精确度，避免过度串行。

4. **最后用真实运行数据回归**
   - 指标：分组数、最大组大小、依赖环/无效引用数、并行时间、脚本失败率、校验失败重试次数、关系变化后的重生成次数。
