# 竞品 TestSprite 处理方案与优化专项 001/002 的对比实验

> ⚠️ **历史档案**：本文写于 2026-12-21，描述当时的旧多 Agent 架构（discovery / planner / healer / Evidence Brief 等）。这些组件已于 2026-12-30 移除，现行架构以仓库根 `AGENTS.md` §1.1/§1.2 为准。本文仅保留历史研究与决策价值，不代表现行实现。
>
> §5『Agent 编制』与各处『Reintest 现状』段落描述的是升级前的 11 Agent 编制，现已收敛为 orchestrator / executor / page-scout / code-exporter 4 个。

- 建立日期：2026-12-21
- 涉及模块：Discovery / Planner 提示词与 skill、计划提案与关系校验、Execution Agent 脚本生成与实跑校验、失败诊断与修复、Healer 收敛
- 关联文档：`docs/optimization/planner-case-relationships.md`（优化专项 001）、`docs/optimization/execution-generator-task.md`（优化专项 002）

## 1. 研究了哪些 TestSprite 材料

TestSprite 的云端核心实现不公开，可获取的公开材料包括：

- 官方文档仓 `TestSprite/Docs`（v1.0 分支，`cli/`、`mcp/`、`web-portal/`、`learn/` 下约 100 篇 MDX）
  - `web-portal/core/ui/agent-exploration.mdx`（探索与笔记）
  - `web-portal/core/ui/agent-plan.mdx`（用例计划与提案）
  - `web-portal/core/ui/ui-test-gen.mdx`（用例生成、验证与执行）
  - `web-portal/core/ui/auto-heal.mdx`（自动愈合）
  - `web-portal/core/ui/ui-rerun.mdx`、`web-portal/core/working-with-test/test-detail.mdx`
  - `mcp/concepts/healing-observability.mdx`（失败分类、flaky、healing 策略）
  - `mcp/concepts/test-type-lifecycle.mdx`、`web-portal/concepts/testing-lifecycle.mdx`
  - `web-portal/core/api/integration-tests.mdx`（依赖链与 per-chain 视图）
  - `mcp/core/regenerate-tests.mdx`、`mcp/core/add-extra-tests.mdx`、`mcp/core/create-tests-new-project.mdx`
- 官方 CLI 仓 `TestSprite/testsprite-cli`（Apache-2.0，TypeScript）
  - `README.md`、`DOCUMENTATION.md`、`VISION.md`
  - `skills/testsprite-verify.skill.md`、`skills/testsprite-ci.skill.md` 等 agent skill 模板
  - `src/commands/result.ts`、`src/lib/result/*`、`src/lib/failures*` 等结果/失败证据呈现代码
- 官方站点 `https://docs.testsprite.com/`

> 说明：TestSprite 的规划、代码生成、分类与 Auto-Heal 推理都在云端，公开资料只能拿到“流程/行为契约/用户可见证据”层面的设计；无法看到其内部 prompt 与阈值。下面的结论按“官方文档明确描述的行为”与“可从 CLI/结果 schema 推断的契约”区分。

## 2. TestSprite 对三类问题的处理方式

### 2.1 用例覆盖：探索 → 笔记 → 计划

官方文档给出的关键做法：

1. **探索不是固定阶段，而是按需发生**（`agent-exploration.mdx`）：新建项目、规划新功能、分析失败时，Agent 都会打开真实浏览器探索；官方原文标准是“**把用户点名的流程走深，同时把应用的每个主要区域至少走一遍**（walks every flow you named in depth, and every main area of the app at least once）”。
2. **探索笔记跨会话共享**：页面、流程、登录方式、测试数据、已知坑点，以及“什么算正确（What counts as correct）”都写入项目级 Exploration Notes；下一次会话先读笔记，不重新摸索。
3. **计划是覆盖导向的提案**（`agent-plan.mdx`）：按 use case 分组，每条有 title、steps、按业务影响排序的 priority；第一份计划“覆盖每个区域中重要的流程，长尾留给后续”。计划卡会把“**本次没覆盖、留给后续的部分**”和“**不确定的预期**”明示给用户，用户可要求 Agent 补充/重写，而不是只做删减。
4. **用例的独立性要求写进入口约定**：每条用例自己创建所需数据、结束时删除；不依赖其他用例先跑；生产环境避免真实写入。需要多步依赖的 API 流程则建模为显式的 chain（`integration-tests.mdx`）。
5. **PRD / 文档 / 仓库是覆盖质量的最大杠杆**：官方明确“A PRD is optional but strongly recommended, the biggest lever on quality”；接入仓库后 Agent 能读到点击不到的 routes/components 并据此出用例。

对应到 Reintest 的现状（12-19 全量验收基线）：

- 22 个项目平均仅 15.9 条用例（最少 6 条，最多 44 条）；大量项目出现 discovery 180–300s 超时、部分 Brief 只有 0 条 verified fact，planner 只能在少量事实上出用例。
- 验收用的用户 prompt 本身写了“用例保持精简，优先覆盖核心流程与关键异常”，并在部分项目里人工追加“提交 8–12 条”，系统性压低了用例数量。
- Discovery 虽有 coverage 字段，但 orchestrator 不会在规划前检查 missing 区域，也不会补探索；planner 提示词/skill 没有“每个 covered 区域至少 1 条 happy path + 核心 CRUD/认证/空态/校验”的硬性覆盖矩阵。
- Planner 多次调用 `create_test_cases` 时，后一次提案只基于已应用版本重建，会丢掉同一会话里前一次待审提案的用例（001 待修问题）。

### 2.2 脚本可靠性：生成即验证 + 语义定位 + 与产品失败分离

TestSprite 的公开契约：

1. **生成后立即验证**（`ui-test-gen.mdx`）：“Generation runs across plan rows in parallel. **Each test is verified after it's generated**; one that can't be generated cleanly is marked Failed so you can try again.”；API 侧同样写明“Each proposed test's code has already passed once”。
   - 关键点：**“生成不干净”是生成阶段问题，不会伪装成产品失败**；也不会把一个未验证过的脚本丢进正式运行再让用户猜。
2. **脚本基于真实页面行为取证**：测试跟随探索时实际走过的流程，包括表单校验、错误态和重定向；定位优先 role/label/text/test-id 语义选择器。
3. **生成可观测**（`mcp/concepts/healing-observability.mdx`）：每次执行收集截图、视频、console 日志、网络请求/响应、断言失败位置，按 functional/error/auth/boundary/UI 等分类汇总。
4. **失败原因确定性分类**：Product Bug / Test Fragility（定位器漂移、时序、瞬态 UI）/ Environment Issue / Contract Violation；分类直接决定报告与是否自动修复，“不能把产品缺陷修成通过”。
5. **flaky 识别**：相同步骤在不同时间点失败、无代码变更时 pass/fail 抖动、对网络/动画/加载敏感 → 给出稳定等待/幂等流程建议，而不是简单重跑。

Reintest 基线（12-19 全量验收）：

- 269 条用例首验通过 56 条（20.8%），最终脚本就绪仅 86 条（32%）；**183 条（68%）失败被记成 `agent_error`（脚本生成/实跑校验失败）**，真正运行期失败只有 4 条 test_fragility、2 条 environment、1 条 product_defect。
- 实测失败归因（182 条 codegen 失败样本）：assertion 超时 63（35%）、定位器等待超时 63（35%）、LLM fetch failed 12、静态校验 11、其他超时 11、网络 6、strict mode 6、其他 10。
- 根因不是“模型不会写 Playwright”，而是：
  1. 修复阶段只把 stderr 尾巴（后 600/4000 字符）交给模型，**看不到失败瞬间页面的真实 URL/标题/文本/ARIA/元素**，95% 以上的修复是在猜；
  2. 瞬时网络/LLM 错误被当作脚本错误重写；
  3. 首验失败后没有按失败类别（脚本/断言/环境）走不同路径，重写全部当脚本修复；
  4. 没有脚本状态模型：**校验失败的脚本仍被写进 `generated_code`**，下次又因 semanticHash 相同被当作可复用脚本。

### 2.3 “让 Agent 看看”的修复闭环

TestSprite 的公开契约：

1. 失败页提供 **Error / Cause / Fix** 三个标签与失败步骤截图、视频；用户点“Have the Agent Look”（或 `/failures`），Agent **把每个失败判成三类之一：应用错了、测试错了、还是有东西挡住了（external obstacle）**。
2. **Auto-Heal 只吸收 UI 漂移**：按钮改名、换设计系统、文案微调时“步骤仍有效的复用，坏掉的步骤在上下文中重新决策（steps that still work are reused, and broken ones are re-decided in context）”；真实的 flow 破损仍然保持 Failed。Saved test 不被悄然覆盖，需显式保存。重跑验证受损用例后才算完成修复。
3. **End-to-End Repair Flow**：Execute and Collect → Analyze and Classify → Decide Healing Path（安全自动修复；需要判断的以 diff 形式建议）→ Verify（重跑受影响用例确认）→ Report（标注 auto-healed vs manually approved）。
4. **“Never change what a test expects just to make it pass”**；分不清时向用户确认；修复循环要能终止（Error/Cause/Fix 保留最后已知错误，重试由用户触发）。
5. 重试只是诊断信号（“Treat retries as diagnostics, not as permanent solutions”）。

Reintest 现状：

- 失败准备层把 95% 的 `agent_error` 归为 `generation_error` → target=generator → `launchCaseVerification` 用同一套无页面证据的生成流程重新生成，**最可能的结局是再次以同样原因失败**；且 `generation_error` 不消耗 `HEAL_MAX_ROUNDS` 预算，用户重复点击可无限循环。
- 当验证执行再次在 codegen 阶段失败时，`failCodegenCase` 没有关闭 heal row（只有 runner 跑完脚本才会关），heal_runs 会长期停在 `verifying`（12-18 基线有 48 条）。
- Healer 拿到的证据只有 `failureError` 的最后截断和旧脚本；生成期校验失败时甚至没有步骤结果/页面快照，只能“改文案”反复提案。
- 修复后验证失败没有“相同失败签名熔断”，也没有“上次同样的自动修复已失败 → 不再重复生成”的判断。

## 3. 映射到优化专项 001 / 002

### 3.1 优化专项 001（Planner 用例关系建模）

TestSprite 的对应做法：

- 用例默认独立（自带数据创建/清理，不依赖其他用例先跑），只有真实需要时才组成显式 chain；chain 有独立的 per-chain 视图和失败定位（`integration-tests.mdx`：Step 级 stdout、Chain-level error“在哪断、为什么”）；
- 失败分析时能发现有副作用的步骤并建议清理/补清理步骤，避免步骤单独能过但破坏链；
- 后端依赖用例支持 fixture setup/cleanup 以及 `--skip-dependencies`（`cli/core/rerun-and-auto-heal.mdx`）。

专项 001 文档的落地方案（本次采用并补齐）：

| 文档要点 | 本次处理 |
|---|---|
| 提案合并：同会话多次提交不能互相覆盖 | `submitCaseProposal` 以最新 applied/proposed 版本为基线合并；新版本创建后归档旧的 proposed，保证每项目同时只有一张待确认卡 |
| 关系字段规范化/校验：`dependsOn` 存在性/自引用/环；`mutates` 小写去重；`isolationScope` 枚举 | 提案创建前确定性校验并抛错回给模型（不存在的 caseKey、自依赖、环、非法 scope 归一化）；`mutates` 小写去重；scope 归一（auth / logged_out / shared-data / null） |
| `orderIndex` 全局顺序 | 新用例从当前基线最大 orderIndex+1 连续分配，不再按每次提案的局部序号重复 |
| `planVersionId` 执行快照 | `codegen.run` 已携带 planVersionId；`loadCaseContext` 改为按 job 的 planVersionId 读取（缺失时才回退 active applied） |
| 复用脚本与调度元数据解耦 | 关系字段仍不进入 semanticHash；关系变化只影响分组；脚本复用由 semanticHash + 脚本状态决定 |
| 调度器质量 | 保持当前确定性分组（auth 前置不合并成巨型链、同资源族按 orderIndex 串行、其他独立并行） |

### 3.2 优化专项 002（Execution Agent 调度 Generator 任务）

TestSprite 的对应做法 → 专项 002 文档的六个研究点：

| 002 研究点 | TestSprite 对应行为 | 本次落地 |
|---|---|---|
| ① 脚本产物状态模型 | Planned/Queued/Running/Passed/Failed/Blocked + 每步证据 | `test_cases` 新增 `script_status`（generated_unverified / validated / failed / environment_blocked）、`script_failure_kind`、`script_diagnostics`、`script_code_hash`、`script_validated_at`、`script_validation_env`；每次生成/校验后写回 |
| ② 自然语言↔脚本匹配（复用/仅验证/增量/重生成） | Auto-Heal 对已有测试“保留有效步骤，坏步骤重新决策”；保存的测试不被覆盖 | 决策矩阵：同定义 + 已验证 + 同环境指纹 + codeHash 一致 → **复用并跳过实跑（验证缓存）**；同定义 + 未验证/失败 → 复用候选并 validate-only；定义变更 + 有旧脚本 → **增量 patch**（把旧脚本与新步骤交给模型改）；无脚本/失败 → 带历史失败证据重生成 |
| ③ Generator 任务拆分/调度 | 计划行并行生成 + 每行独立验证 | 保持组级任务 + 组内并发（前一轮实验已否决把组内并发从 3 提到 6）；本次补上分失败类型走不同路径，避免无效重写 |
| ④ 快速验证与失败原因区分（四级验证/失败矩阵） | 生成后立即验证；失败分类为 app/test/environment | Level 0 静态校验增强（识别截断 finish_reason=length、LLM 瞬态重试）；Level 3 实跑校验升级为**带失败现场取证**的 harness；确定性失败族：`script` / `assertion` / `environment` / `timeout`；环境瞬态重试 1 次后直接归 `environment_issue` 不重写脚本；`assertion` 类交给 Healer 核对预期而不是盲目重生成 |
| ⑤ 验证状态持久化 | 结果、证据、分类结构化保存 | 校验失败时 `failureCause` 保存结构化诊断 JSON（失败步骤、页面 URL/标题/文本/ARIA/可交互元素、console/失败请求、截图路径），同时写入 `script_diagnostics`；eval_codegen_runs 与 UI 可查 |
| ⑥ 与 codegen.run / 关系数据同步 | — | 见 001 的 planVersionId 快照与复用/重生成解耦 |

### 3.3 不确定点的多方案推理与实验

#### 实验 A：修复阶段给模型“失败现场页面证据” vs 只给报错尾巴

- 假设：多数 locator/assertion 失败可以通过失败瞬间页面的真实 ARIA/元素列表精确修复；只看 stderr 只能猜。
- 方案 A1（旧/对照）：修复提示只带 `failure.slice(-4000)`（traceback 尾巴）+ 旧脚本。
- 方案 A2（本次实现）：Python 校验 harness 在异常展开、`context.close()` 之前抓取页面状态（mock `BrowserContext.new_page` 记录页面、在 `close()` 时利用 `sys.exc_info()` 判断异常在途并抓取 URL/title/可见文本/ARIA/可交互元素/console/失败请求/截图），修复提示把这份证据放在最前面；同时比较失败签名，相同签名修复后不再进入下一轮。
- 实验样本：12-18 全量验收中失败的 6 条真实用例（BookStack 2、SauceDemo 2、BlazeDemo 2），使用相同的新代码与新校验 harness，仅切换 `CODEGEN_REPAIR_DIAGNOSTICS=0/1`，每组最多 2 轮修复：

| 方案 | 样本 | 首验通过 | 最终脚本就绪 | 说明 |
|---|---:|---:|---:|---|
| 原基线（12-19 数据，同一批用例） | 6 | 0 | 0 | 6 条均因脚本生成校验失败记 `agent_error` |
| A1 无页面证据修复（新 harness，只给错误文本） | 6 | 0 | 1 | SauceDemo 1 条经 2 轮修复通过 |
| A2 失败现场证据修复（本次实现） | 6 | 2 | 4 | BlazeDemo 2 条首验直接通过；SauceDemo 2 条 1–2 轮修复通过；BookStack 2 条剩余失败经诊断为断言预期与页面实际不符（“My Recently Visited” 标题不存在/登录页无 Log In heading），属于用例预期需核对，不应由 generator 削弱断言 |

- 结论：采用 A2。修复提示带失败现场证据把样本最终就绪率从 1/6 提到 4/6，且剩余失败被正确识别为 `assertion` 类，可路由给 Healer 核对用例预期，避免无限重生成。

#### 实验 B：瞬时环境失败是否重写脚本

- 假设：12-19 验收里 `net::ERR_EMPTY_RESPONSE`、LLM `fetch failed` 等是站点/网络/模型网关瞬态问题；直接进入脚本修复会消耗 2 轮修复且最终仍记 `agent_error`。
- 方案 B1（旧）：任何校验失败都进修复循环，2 轮后记 `agent_error`。
- 方案 B2（本次实现）：`verifyGeneratedScript` 对 `environment` 类失败在内部重试 1 次（间隔 2s）；仍失败则返回 `failureKind=environment`，codegen 不做 LLM 修复，直接标记 `environment_blocked` / `environment_issue`；LLM 调用对 `fetch failed/5xx/429` 重试 1 次；运行器失败分类同样把网络错误划入 `environment_issue`。
- 结论：采用 B2；验收中这类失败不再被误计为“脚本写错”，也不会触发无意义脚本重写。

#### 实验 C：用例覆盖提示、证据简报可用性与提案合并

- 方案 C1（旧）：planner 提示只有 “Cover critical paths without duplicating existing tests”；discovery 超时/部分 Brief 时直接规划；多次 `create_test_cases` 互相覆盖。
- 试点中发现的两个“覆盖杀手”：
  1. `save_evidence_brief` 把整份简报限制在 6000 字符、单条事实 claim 上限 400 字符（工具 schema 硬校验）。真实站点探索往往产出 20–30 条已验证事实、11k 字符左右，模型连续被拒后耗尽 discovery 时间预算（270s 超时），planner 只能拿到 0–1 条事实；BlazeDemo 试点中两次保存分别因 `brief_too_long:11117>6000`、`facts.8.claim expected at most 400 characters` 被拒。
  2. 发现超时后没有确定性回退简报（只有纯文本 partial snapshot），下游 planner 无法从结构化事实出发。
  修复：简报上限提升到 12,000 字符；schema 放宽到可接收超长文本，服务端校验前**确定性裁剪**（claim/ref/goal/coverage 字段裁剪、超预算时按覆盖引用合法性收缩事实，并把失去引用的 covered 降级为 partial）；发现提示词/skill 改为**分阶段保存**：主导航第一轮扫描后（约 6–12 次浏览器操作）先保存一份阶段性 Brief，深入后结束前再更新（后一次覆盖前一次）；并在 discovery 超时且未保存简报时，从 active 项目记忆（含正文、来源引用与置信度）自动生成并保存一份 Evidence Brief 供 planner 使用（`run.ts` → `buildPartialEvidenceBrief` → `saveEvidenceBrief`）。
  试点观测：BlazeDemo 未修复前 discovery 两次保存分别因 `brief_too_long:11117>6000` 和 `facts.8.claim expected at most 400 characters` 被拒；修复后同一站点 discovery 依次保存 4,094 字符/9 条 verified 事实与 7,793 字符/16 条 verified 事实（coverage: 5 covered / 1 partial / 2 missing），不再依赖超时兜底。
- 方案 C2（本次实现）：
  - Discovery：先广度后深度，主导航每个主要区域至少走一遍；尽早保存 Brief；
  - Orchestrator：规划前检查 Brief coverage 的 missing/partial 主要区域并补探索；委托 planner 时明确要求完整覆盖，不再要求“精简”；
  - Planner prompt/skill：添加覆盖矩阵（covered 区域≥1 happy path、CRUD/认证/搜索/校验/边界）+ 不限数量 + 关系字段契约；多次提交合并；
  - 验收脚本本身也改为中性的“覆盖全面”提示词，不再下发“保持精简/8–12 条”的限制。
- 结论：采用 C2；全量 22 项目的用例数、覆盖与通过率见验收报告（`docs/optimization/acceptance-20261221.md`）。

TestSprite CLI 的结果证据契约也印证了“证据落盘”思路：`testsprite result get --out` 会写出 `result.json`、`script.py`、整段视频、`steps/<NNN>.png|html` 以及登录受阻时的 `sign-in/steps/...` 证据（`src/lib/result/evidence.ts`）。Reintest 的校验 harness 同样把失败页面截图、ARIA、文本与元素清单落盘，并随失败记录进入修复/Healer 上下文。

#### 实验 D：“让 Agent 看看”修复循环收敛

- 方案 D1（旧）：所有 `agent_error`/`generation_error` 走 generator 重新生成；不记录重复尝试；验证执行 codegen 失败不关闭 heal row；assertion 失败也无限重生成。
- 方案 D2（本次实现）：
  - 校验诊断 `failureCause` 透传到 `prepareHeal` 的 `classifyFailedCase`：`environment` → 环境；`assertion` → Healer（核对用例预期/脚本）；其余脚本/生成类 → Generator；
  - Generator 再生成时把原始失败的诊断 JSON 作为 `priorFailures` 带入 codegen 的生成提示（第一条决策证据）；
  - 对同一 failed case result 已有自动重生成且验证仍失败 → 第二次点击直接 `escalated` 并给出原因，不再重复相同尝试；签名归一化比较（去 URL/数字/空白）作为兜底；
  - 验证执行在 codegen 阶段失败时同步关闭 heal row（`failCodegenCase` 更新 `heal_runs` 状态），runner 侧本来就会在脚本跑完后关闭；
  - 修复后验证通过 → heal row `completed`，原始失败用例记录“已验证通过”。
- 结论：采用 D2；全量验收中“让 Agent 看看”的成功率与失败终止情况见验收报告。

## 4. 本次代码变更清单

| 文件 | 变更 |
|---|---|
| `backend/agent/src/script-verify.ts` | 新增带失败现场取证的 Python 校验 harness（异常在途时抓 URL/title/text/ARIA/元素/console/失败请求/截图）；环境瞬态重试；确定性失败族分类；诊断结构返回 |
| `backend/agent/src/agents/script-writer.ts` | 修复提示前置失败现场证据；失败步骤/元素/ARIA 渲染；增量改写模式；历史失败证据块；截断（finish_reason=length）检测与重试；LLM 瞬态重试 |
| `backend/agent/src/agents/codegen.ts` | 002 决策矩阵（复用缓存/仅验证/增量 patch/重生成）；失败签名熔断；环境失败不重写；脚本状态与诊断持久化；planVersionId 快照读取；`CODEGEN_REPAIR_DIAGNOSTICS` 实验开关 |
| `backend/agent/src/worker.ts` | codegen 失败按类型写 failureClass/failureCause；验证执行失败时关闭 heal row；向 codegen 传递 planVersionId / priorFailures |
| `backend/agent/src/heal.ts` | 修复证据与诊断透传；重复自动修复熔断（同一 caseResult 已失败过则 escalate）；验证任务带 priorFailures |
| `packages/shared/src/heal.ts` | 失败分类读取诊断 JSON：environment→环境、assertion→Healer、script/generation→Generator |
| `backend/runner/src/worker.ts` | 脚本执行注入 `TEST_TIMESTAMP` / `TEST_RUN_ID` |
| `backend/agent/src/tools.ts` | 001：待审提案合并、归档旧 proposed、关系字段规范化/校验（自依赖/引用/环）、全局 orderIndex |
| `backend/db/src/schema.ts`、`backend/db/migrations/0032_script_validation_state.sql` | 脚本状态与诊断列 |
| `backend/queue/src/index.ts` | CodegenRunJob 增加 priorFailures |
| `packages/shared/src/agent-defaults.ts`、`backend/agent/skills/*.md` | 覆盖导向的 orchestrator/discovery/planner 提示词与 skill（中文） |
| `backend/api/src/routes/projects.ts` | plan/apply 接受 experimentTag，便于验收归因 |
| `scripts/acceptance/run_acceptance.py` | 基于 REST API 的全量 22 项目自动化验收驱动（创建项目/环境/账号→会话→自动处理审批卡片→应用并运行→按需触发修复→采集指标） |

## 5. 对照 TestSprite 公开职责的 Agent 编制（2026-12-21 补全）

按 TestSprite 官方文档公开的职责、并严格限定在本平台“Web 应用端到端测试”职责范围内，补齐底层 Agent（内置 Agent 从 6 个扩展到 11 个，`DEFAULT_AGENTS_VERSION = 32`，`pnpm check:agents` 校验）：

| TestSprite 公开职责 | 对应 Reintest Agent | system | 说明 |
|---|---|---|---|
| Setup / 项目 / 环境 / 登录凭据 / 审批卡 | `orchestrator`（主 Agent） | test-generation | 对话控制平面；创建项目、环境、凭据安全卡片、计划确认闸门 |
| Exploration & Notes（探索、项目笔记、“什么算正确”） | `discovery` | test-generation | 真实浏览器 + 代码仓勘察，Evidence Brief + 项目记忆 |
| PRD / 文档规范化（Normalize requirements / what counts as correct） | `requirements-analyst`（新增） | test-generation | 读取 PRD/产品/API 文档与代码仓，输出可验证验收标准、业务规则、待验证问题 |
| Plan / Proposed Test Cases（按 use case 用例提案） | `planner` | test-generation | 覆盖矩阵驱动，提交可审阅自然语言用例提案 |
| Coverage / Plan Review（覆盖审计、add tests、避免重复） | `coverage-reviewer`（新增，只读） | test-generation | 对照 Evidence Brief/覆盖快照审计覆盖缺口、重复与关系元数据 |
| Test Data & Fixtures（确定性数据、清理、隔离、依赖链 fixture） | `data-designer`（新增，只读） | test-generation | 输出去重前缀、create/cleanup/destructive、资源族与依赖链契约 |
| Test Generation（用例→Playwright Python 脚本、生成后验证） | `generator` / `executor` | execution | 生成阶段直接 writer + Generator soul，实跑校验 harness |
| Failure Analysis（Error/Cause/Fix，区分 app/test/environment/contract；flaky） | `diagnostician`（新增，只读） | test-generation | 结合运行证据/页面现场/历史运行判定根因，不直接改用例或脚本 |
| Auto-Heal（UI 漂移恢复、保留有效步骤、重跑验证） | `script-fixer`（新增） | execution | 代码生成修复轮优先使用其 soul/model；保留锚点与断言强度、重复签名熔断；保留 `healer` 负责用例/脚本提案修订与用户确认 |
| Notify / Reporting / 回归监控 | orchestrator + 平台运行报告 | test-generation | 运行结果、失败分类、验收报告 |

新增 Agent 均遵循单一职责、最小工具白名单、中文 soul/skill、不跨 system 委派；`diagnostician` / `coverage-reviewer` / `data-designer` 只读不写；`script-fixer` 仅可保存脚本且受 `EXECUTION_FORBIDDEN_TOOLS` 过滤。新增中文 skill：`requirements-analysis`、`coverage-audit`、`test-failure-diagnosis`、`test-data-design`、`auto-heal-script-repair`。

> 范围说明：本平台当前只支持 **Web 应用端到端测试**，不支持 API 测试。竞品文档中的 API Testing / Contract Violation / Auto-Auth 仅作为竞品能力记录，不进入本平台 Agent 编制。

## 6. 验收结果

见 `docs/optimization/acceptance-20261221.md`。
