# 测试用例生成：提量、提质、提速、提高覆盖深度与广度完整方案

日期：2026-12-28
适用：Reintest 通用 Web 应用端到端测试用例生成（禁止站点专项规则）

> 2026-12-30 架构升级说明：本文件的绝对耗时（84–185.6 min 等）与多 Agent 结论仅作历史记录，不再作为验收基线；新验收以竞品录屏 17 分钟时间基线、三数据集（BookStack / Invoicing / ReinPlan）五维 + 稳定性为准，见 `docs/optimization/test-generation-acceptance-plan-20261230.md`。固定多 Agent 专家与平台委派已移除，生成/修复统一走主 Agent 循环 + 按需原生只读子 Agent（见 `test-generation-agent-architecture-upgrade.md`）。
数据来源：`docs/experiments/case-generation-optimization/results.md`、`manifest.json`、会话痕迹与 `.reintest` 工件。

## 0. 结论摘要

当前单 Agent 流水线已经能稳定产出数量达标（≥5×）的用例，但复盘暴露三个核心问题：

1. **速度瓶颈在“探索/行为探测 + 清理”和“起草”两个阶段**：4 个基线的 `probing+cleanup` 占总耗时约 38%–96%，`drafting` 占 16%–77%；浏览器工具占全部工具调用的约 70%–77%（BookStack 656 步、Invoicing 892–1152 步、ReinPlan 943 步）。提速必须优先解决重复浏览器往返、串行单线程探索和长上下文重放，而不是只调模型参数。
2. **质量风险从“有没有用例”转为“场景是否独立、是否可判定、清理是否闭环”**：ReinPlan r6 57 条数量达标但 v4 审计因机械拆碎/重复静态用例判 79/Fail；Invoicing 6 轮因应用无 Purge 如实 blocked。质量必须靠确定性契约、清理闸门与独立审计兜底，不能靠提示词口号。
3. **提量与覆盖深度的根因分为两类**：探索信息不足（模块/能力/负向/角色/边界行为没记录）与场景设计不足（verified 行为不少但只写 happy path 或把一条完整业务链拆碎）。因此提量与覆盖要同时补“信息广度/深度”和“场景设计模板”，并以 `uncoveredBehaviors`、必需行为缺口、场景矩阵缺口和 v4 场景审计共同判定。

下面给出四条工作线、对应实验臂、实现方案、客观验收阈值和仅由人决定的主观项。实验按“先裸跑 → 单因素 → 组合优胜项”推进；当前基线已采集，`QTY-01`（v4 场景导向）正在三个数据集上运行，其余实验臂按优先级落地。

## 1. 客观基线

### 1.1 数量/质量/速度基线

| 实验臂 | 数据集 | 用例 | 行为(verified/total) | uncovered | 清理 | 耗时(min) | cases/h | LLM 消息 | cacheRatio | 浏览器步 | 最大静默(min) |
|---|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|
| BASE-INVOICING-R5 | invoicing | 46 | 50/59 | 0 | blocked（应用无 Purge） | 164.7 | 16.8 | 83 | 0.494 | 892 | 9.1 |
| BASE-BOOKSTACK-R6 | bookstack | 57 | 64/67 | 0 | verified | 84.0 | 40.7 | 42 | 0.491 | 656 | 9.1 |
| BASE-INVOICING-R6 | invoicing | 56 | 47/47 | 0 | blocked（Products/Tax 无 Purge） | 185.6 | 18.1 | 53 | 0.495 | 1152 | 9.2 |
| BASE-REINPLAN-R6 | reinplan | 57 | 36/45 | 0 | verified | 134.8 | 25.4 | 7* | 0.391 | 943 | 9.5 |
| QTY-01: Invoicing (v4) | invoicing | 55 | 43/44 | 0 | blocked（应用无 Purge） | 122.7 | 26.9 | 28 | 0.494 | 626 | 10.7 |
| QTY-01: ReinPlan (v4) | reinplan | 19 | 34/38 | 0 | verified | 90.0 | 12.7 | 6* | 0.492 | 556 | 6.4 |
| QTY-01: BookStack (v4) | bookstack | 55 | 70/71 | 0 | verified | 159.5 | 20.9 | 10* | 0.492 | 851 | 10.2 |

\* ReinPlan 的 LLM 消息计数偏低是 usage 事件不完整，不作为模型调用量结论。

QTY-01 Invoicing 的 v4 场景审计为 **93/A+**（43/43 verified 被引用、零红线；46 条多行为端到端场景）；相对 BASE-INVOICING-R6：用例数 55 vs 56 基本持平，但耗时 122.7 vs 185.6 min、吞吐 26.9 vs 18.1 cases/h（约 +49%），质量分 93 vs 91，且清理仍因应用无 Purge 如实 blocked。阶段耗时：到 inventory 5.2m、probing+cleanup 42.8m、到首条用例 61.6m、drafting 56.9m、review 4.2m。说明 v4 场景导向能提升吞吐与场景独立性，但清理 blocked 属于应用能力问题。

QTY-01 ReinPlan 的 v4 场景审计为 **83/B**：19 条均为完整场景、零红线、cleanup verified，但数量 1.73× 未达 5× 门槛；低数量归因是**探索信息不足 + 应用侧阻断**为主（发布组件选择器无选项、工作流添加流程无响应，导致发布创建/状态流转、流程配置/审批 blocked），场景设计不足为次因；禁止用机械拆碎/重复静态检查凑数。相对 BASE-REINPLAN-R6：r6 的 57 条因拆碎/重复被 v4 审计判 Fail，本轮 19 条质量 83 分但数量未达标，说明后续需先解决探索/应用阻断与证据体量，再扩展独立场景。

QTY-01 BookStack 的 v4 场景审计为 **96/A+**（70/71 verified 全覆盖、cleanup verified、零红线、4 条 Low 只读仅占 7%），55 条全部为完整业务链场景；但耗时 159.5 min 高于 r6 的 84.0 min（吞吐 20.9 vs 40.7 cases/h），归因是首轮探索/场景设计不足后补探（行为 32→71、场景 12→55）、2 次 Codex 自动上下文压缩以及审计期间 worker 重启导致的最大 10.2 min 静默/恢复；属于速度优化项而非质量问题。

### 1.2 阶段耗时（分钟，按事件时间计算）

| 实验臂 | 到 inventory | inventory | probing+cleanup | 到首条用例 | drafting | review/finalize | 合同扫描(files/passPrefix/action+assertion/TIMESTAMP/hardcodedOrigin/placeholder) |
|---|---:|---:|---:|---:|---:|---:|---|
| BASE-INVOICING-R5 | 2.5 | 0.9 | 158.8 | 52.8 | 109.3 | 2.6 | 46/46/46/37/0/0 |
| BASE-BOOKSTACK-R6 | 5.2 | 1.0 | 65.0 | 49.3 | 30.8 | 3.9 | 57/57/57/46/0/0 |
| BASE-INVOICING-R6 | 3.8 | 1.4 | 171.9 | 38.4 | 142.2 | 5.0 | 56/56/56/43/0/0 |
| BASE-REINPLAN-R6 | 41.8 | 24.0 | 51.1 | 111.4 | 21.4 | 2.0 | 57/57/57/39/0/0 |

观察：
- 探索与探测清理阶段长且高度重复：浏览器步骤占主导，单会话 650–1150 步。
- 起草阶段与探测阶段存在长尾重叠/返工（ToFirstCases 已较大，drafting 仍占用大量时间），说明串行等待和重复读取证据是主要浪费。
- 契约扫描全部通过 pass 前缀/action+assertion/无硬编码 origin/无占位词；但写用例 TIMESTAMP 覆盖不是 100%（37/46、46/57、43/56、39/57），需要确认无写行为的只读用例例外并对“写用例”做精确率统计。
- 数量达标但质量分差最大的是场景独立性（ReinPlan）与清理能力限制（Invoicing），不是格式。

## 2. 方案总览（四条工作线）

| 工作线 | 目标 | 核心手段 | 主要实验臂 | 客观验收 |
|---|---|---|---|---|
| 提量 | 稳定 ≥5× 且不凑数 | 场景分类矩阵 + 低数量诊断 + map-reduce 并行起草 + 状态图/组合矩阵补场景 | QTY-01/02/03/04 | ≥5×、场景审计无机械拆碎/重复、每 core 实体多场景 |
| 提质 | 可交付、可判定、可清理 | 确定性契约 + 清理闸门 + 独立 verifier + 变形/不变量断言 + 证据溯源 | QLT-01/02、COV-05 | v4 ≥80、目标 ≥90；0 红线；uncovered/invalid=0；cleanup verified 或如实 blocked |
| 提速 | 同等或更高质量下吞吐翻倍 | 并行只读探索 + 浏览器批量动作/紧凑快照 + 工件优先上下文/缓存 + 模型路由 + 增量起草重叠 | SPD-01..06 | cases/h 相对基线 ≥2×（目标 2.5–3×），质量不降级，最大静默不增 |
| 覆盖深度/广度 | 不漏核心模块与关键风险 | 导航清单守卫 + 状态/迁移边覆盖 + 角色权限矩阵 + 表单等价类/边界 + 跨实体不变量 | COV-01..05、QTY-03/04 | 导航路由全部映射；核心实体行为族齐全；角色/负向/状态/跨实体覆盖矩阵达标 |

## 3. 提量方案（Quantity）

### 3.1 根因判断（先诊断再补）
在 `get_test_design_status` 与 `coverage-audit` 中强制输出两类诊断：
- **探索不足**：模块漏登记/随意 secondary/必需 capability 缺口/无负向与边界行为/角色凭据未收集或 blocked 未尝试。
- **设计不足**：verified 行为足够但场景单薄（只有 happy path、缺少变体/角色/负向/状态反转/搜索空态/持久化/报表），或把完整业务链拆成微用例。
修复顺序：先补信息（探索/探测），再补场景；不允许用重复/拆碎/静态页面检查凑数量。

### 3.2 场景分类矩阵（QTY-01，质量基线）
每个 core 实体按以下场景族检查“有证据且有用例”，每个场景可以覆盖多个相关功能点，形成一条完整 E2E 事务：
1. 创建-读取-持久化完整事务（含刷新/详情页/列表）
2. 更新完整事务与联动校验
3. 删除/归档/恢复/Purge 生命周期（按实际可观察能力，软删无 Purge 如实标注）
4. 计算变体：固定折扣、百分比折扣、税、多行项目、数量/金额边界（各变体独立场景）
5. 状态流转与反转/取消/冲销（发送、审批、支付、作废、恢复）
6. 跨实体同步与选择器预填（关联列表/余额/汇总）
7. 转换/克隆/合并/导出/报表聚合
8. 校验/非法/重复/必填/负向场景
9. 搜索/筛选/排序/分页/空态/无结果
10. 未保存守卫/离开确认
11. 权限/角色差异（每角色独立环境探测与证据）
12. 认证/会话/登出/受保护路由
13. 报表/仪表盘/审计/通知
同一场景族下，仅当前置条件、角色、数据变体或预期终态不同才拆成新用例；连续操作链保持为一条完整场景。

### 3.3 Map-reduce 并行起草（QTY-02）
- 探索与清理完成后，按模块/行为切片生成结构化“场景草案工件”（JSON/Markdown），由 3–5 个并行起草 worker 生成候选场景及 behaviorRefs/data/cleanup。
- 主 Agent/lead 合并去重、检查场景独立性与依赖，再调用 `create_test_cases` 批量提交；verifier 做覆盖与契约复核。
- 目标：把 drafting 阶段耗时降低 40%–60%，同时通过统一切片减少上下文重复与遗漏。

### 3.4 状态图与组合矩阵（QTY-03/04）
- 从页面/详情/操作证据构建实体状态与迁移图；覆盖顶点（状态）与边（操作+结果），为未覆盖边生成场景。
- 对表单字段、选项、校验提示建立等价类/边界值/决策表，生成负向与边界场景；只对已实际观察到的字段/校验写入用例，未验证项保持 blocked。

## 4. 提质方案（Quality）

### 4.1 确定性契约（优先改底层，已在部分落地）
- `create_test_cases` 闸门：状态缺失、必需行为缺口、清理 pending/stale、未映射主导航路由直接拦截并返回下一步。
- 契约校验：pass 标准前缀、action+assertion、写用例 `${TIMESTAMP}`、清理 action+assertion、behaviorRefs 必须 verified、禁止硬编码 goal.baseUrl origin、禁止占位/条件词。
- 清理：按 marker×view（Active 与 Deleted/Archived）验证，软删必须 Purge（若 UI 实际提供）；无 Purge 时明确 blocked 及残留说明，不虚构清理动作。
- 新增建议：**重复/拆碎检测**（标题/步骤/断言/行为集合相似度 + 单步骤微用例识别）、写用例 TIMESTAMP 精确率统计、case md 与实际 plan 版本一致性校验。

### 4.2 独立 verifier 与质量审计（QLT-01）
- 起草完成后由只读 `coverage-reviewer`/verifier 独立审计：v4 场景独立性、证据真实性、断言强度、清理闭环、重复/遗漏、角色/负向/状态覆盖；输出结构化缺口与 `suggestedIntent`。
- 失败项由主 Agent 在提交前修复；闸门不通过不允许进入 review/交付。
- 客观评分与红线检查由脚本/DB 证据生成，不靠口头总结。

### 4.3 变形/不变量断言（QLT-02）
- 对金额/余额/聚合/筛选/CRUD 关系写入不变量场景（例如创建前后余额差、子记录增删后父汇总变化、筛选结果均满足条件、刷新后值不变、转换前后金额关系）。
- 目标：提高断言深度与缺陷检出，减少只验证“页面显示某文案”的浅用例。

## 5. 提速方案（Speed）

### 5.1 阶段目标
以 BookStack 40.7 cases/h 为当前最高基线，目标在质量不降级前提下达到 **80–120 cases/h**；Invoicing/ReinPlan 提升 2–3×；最大静默不高于基线，watchdog 不误杀正常推理。

### 5.2 手段与实验臂
1. **并行只读探索（SPD-01，优先）**：3–5 个模块 worker 并行勘察只读页面/表单/列表（独立 `browserKey`/上下文，只产出结构化工件），主 Agent 串行做写入探测与状态记录。预计压缩 `probing+cleanup` 与探索墙钟 2–3×；需确保浏览器并发上限与页面隔离。
2. **浏览器批量动作 + 紧凑快照（SPD-02）**：一次工具调用执行若干确定性表单步骤（open→snapshot→fill/click→snapshot 摘要），返回结构化 delta 而非整页文本；减少 roundtrip、token 与浏览器步骤。
3. **工件优先上下文 + 选择性读取 + prompt 缓存（SPD-03）**：状态/笔记/证据落盘，模型按需 `read/grep`；稳定 system/tool 前缀、减少重复大对象注入；调优 `CODEX_AUTO_COMPACT_TOKENS` 避免过早压缩导致重复探索。
4. **模型路由（SPD-04）**：探索/整理/场景草案使用较快模型，最终合并/审计/关键断言使用强模型；同一提示与工具集对比耗时、成本、质量与缺陷检出。
5. **异步子任务 + 增量起草（SPD-05）**：模块探索完成后即启动该模块场景草案，不必等全站探索结束；持久检查点支持局部重试，减少长尾等待。
6. **组合优胜项（SPD-06）**：单因素实验确定收益后组合，独立验证是否叠加有效、无质量回退。

### 5.3 观测与防回退
- 每次实验用全新项目/会话、同一提示词；采集 elapsed、阶段耗时、cases/h、LLM 次数、cache ratio、browser steps、max silence、uncovered/cleanup/contract/质量分。
- 任何提速改动若导致 v4 质量分下降、红线出现、清理退化或静默显著增加，即回退/重做。

## 6. 提高覆盖深度和广度方案（Coverage）

1. **导航清单守卫（COV-01）**：浏览器快照自动记录主导航路由，`inventory.unmappedNavRoutes` 未映射时阻止提交；所有可达模块至少读观察，可写模块至少安全写探测或明确 blocked/skipReason。
2. **状态/迁移边覆盖（COV-02）**：建立实体状态与操作迁移图，跟踪 vertex/edge coverage；为未覆盖迁移补探测和场景。
3. **角色/权限矩阵（COV-03）**：每个角色独立环境与凭据安全卡片，分别记录行为证据与权限差异场景；仅确实无凭据时 blocked。
4. **表单校验等价类/边界（COV-04）**：必填、非法格式、重复、边界值、取消/未保存；证据必须来自真实探测。
5. **跨实体不变量（COV-05）**：关联列表、余额、汇总、转换/冲销的跨页一致性断言。
6. **覆盖指标**：模块覆盖率、core 实体行为族覆盖率、verified behaviors/case、行为 kind 数、角色场景数、负向/状态/跨实体场景数、场景审计结论；与竞品做覆盖矩阵对比。

## 7. 实验执行与当前状态

已建立：
- `docs/experiments/case-generation-optimization/manifest.json`：22 个实验臂（基线 + QTY/QLT/SPD/COV 计划）。
- `scripts/experiments/collect_case_generation_metrics.py`：从 Postgres + `.reintest` 工件采集数量/质量/速度/覆盖/契约/阶段耗时指标，支持 QTY-01 多数据集 runs。
- `docs/experiments/case-generation-optimization/error-ledger.json`：错误台账，执行“同一错误第二次出现才沉淀 Skill、优先改底层逻辑”。

当前状态：
- 4 个基线已完成（见 §1）。
- `QTY-01`（Quality Bar v4 场景导向）三个数据集全部完成：Invoicing（55 条、93/A+、cleanup blocked、122.7 min）、BookStack（55 条、96/A+、cleanup verified、159.5 min）、ReinPlan（19 条、83/B、cleanup verified、90.0 min；应用阻断导致数量未达 5×）：
  - invoicing `/projects/3add2043-3dec-470f-8140-740b1f99ecd5` session `763593f2-578f-4193-80a6-c07f7994aa84`（completed）
  - bookstack `/projects/09017c06-244e-47d2-84c6-06a06484e889` session `60e02c14-b7d7-4072-95ee-69d920c1670f`（completed）
  - reinplan `/projects/3d7d1438-fe83-45bc-a49e-eb3596479205` session `61cc0ba4-76a4-4d3b-98e7-1b48601eed85`（completed）
- `QLT-01` 已落地的确定性部分：test-design contract 新增近似重复检测（标题/步骤/通过标准相似度，拒绝 batch 内或与已有用例近似重复），`mcp-server.ts` 支持取消进行中的 MCP tool call；`pnpm test` 通过。
- 其余实验臂按顺序执行：`SPD-01` → `QTY-02`/`SPD-02`/`SPD-03` → `QLT-01` 独立 verifier 对比 → `QTY-03`/`COV-02` → `SPD-04/05` → `SPD-06` 组合验收。

## 8. 仅由人决定的主观项

以下事项实验数据无法替人决策，需要人工偏好确认：
1. 边界场景的业务优先级排序（哪些风险优先于数量/速度）。
2. 同等客观质量下，自然语言措辞/可读性风格选择。
3. 目标冲突时的取舍（例如略慢但覆盖更全 vs 更快但稍少边界场景；建议默认质量红线优先、其次吞吐）。
4. 已知产品缺陷是作为【已知缺陷观察】保留在计划中，还是从交付计划中单独列出。
5. 生成工件的视觉/UI 呈现与话术风格偏好。

其余决策以客观指标与阈值判断：数量 ≥5×、质量 v4 ≥80（目标 ≥90）、0 红线、uncovered/invalid=0、cleanup verified 或有证据 blocked、角色/覆盖矩阵达标、速度目标与质量不降级。

## 9. 下一步（按优先级）

1. 收集并复盘 `QTY-01` 三数据集结果，更新 §1 与场景审计结论；若不足 5× 或质量回退，执行低数量归因并补探索/场景。
2. 实现 `SPD-01` 并行只读探索实验开关与隔离，优先在 BookStack/Invoicing 跑单因素对比。
3. 实现 `SPD-02/SPD-03`（浏览器批量动作与工件优先上下文/缓存）并量化 token/步数/墙钟变化。
4. 实现重复/拆碎检测与独立 verifier（`QLT-01`），将 v4 场景审计自动化进入闸门。
5. 依次跑 `QTY-02/03/04`、`COV-02/03/04/05`、`SPD-04/05`，最后 `SPD-06` 组合在三个数据集完成 5× 与质量验收。


## 10. 多 Agent 实验首批结论（2026-12-29，实测）

已实现通用实验开关（按项目名 `EXP-MA-EXPLORE` / `EXP-MA-BOTH` 识别；主 Agent 获得 `list_agents`/`run_specialist` 并注入通用实验指令），并在真实全新项目上跑完两臂：

| 实验臂 | 数据集 | 用例 | 行为 verified | 清理 | 耗时 | cases/h | 质量/备注 | 对比单 Agent QTY-01 基线 |
|---|---|---:|---:|---|---:|---:|---|---|
| QTY-01 单 Agent（基线） | Invoicing | 55 | 43/44 | blocked（应用无 Purge） | 122.7m | 26.9 | 93/A+ | — |
| SPD-01 并行只读探索（MA-EXPLORE） | Invoicing | 16 | 39/39 | blocked | 79.8m | 12.0 | 约85/B，数量1.45×不达标 | 数量/质量/吞吐均下降 |
| QTY-01 单 Agent（基线） | BookStack | 55 | 70/71 | verified | 159.5m | 20.9 | 96/A+ | — |
| QTY-02 并行探索+并行起草（MA-BOTH） | BookStack | 19 | 39/39 | verified | 74.2m | 15.4 | 数量未达标；planner 起草未触发 | 数量/吞吐下降 |

**关键根因（可复核证据）**：
- 两臂的 4 个并行 `discovery` 子任务实际分别耗时 530s–1430s；父 Agent 的 `run_specialist` 调用在 **600s**（Codex MCP `tool_timeout_sec=600`）被 `timed out awaiting tools/call after 600s` 截断；子 Agent 之后才完成，输出未被主流程消费。
- 子任务虽并行启动，但当前委派是**同步阻塞等待全部任务**，没有按完成粒度回收/增量写入工件，也没有子任务超时后的局部结果恢复；主 Agent 超时后降级为单 Agent 继续，反而损失 10 分钟左右并降低探索广度/场景数。
- `EXP-MA-BOTH` 在清理 verified 后没有实际触发 planner map-reduce 起草（`run_specialist` 仅 1 次 discovery，`agent_run_started planner=0`），说明仅靠提示词无法可靠驱动多阶段多 Agent 编排。

**结论**：当前这版多 Agent 实现**没有带来提量、提质、提速收益，反而显著回退**；不应替换单 Agent 架构。若未来继续推进多 Agent，必须先修底层编排（异步/持久化子任务、按任务独立超时与部分结果回收、完成即写入工件、确定性阶段闸门与预算控制），再按实验矩阵重新验证；在此之前真实架构应保持单 Agent（生成 orchestrator + heal healer；执行 executor），并清理未使用/遗留 Agent 展示。

**补充复核（EXP-MA-BOTH-BookStack 最终报告）**：
- 4 个 discovery 子任务耗时 530s/1013s/1134s/1172s；父 `run_specialist` 在 600s 超时返回错误，结果未被主 Agent 消费（无读取 brief/memory 事件），planner map-reduce 完全未触发（planner 运行数 0）；19 条用例全部由 orchestrator 自行起草并应用 v4。
- 状态文件 `cleanup=verified`，但独立 DB 复核发现本会话残留 2 条未清理草稿页（BookStack `pages.id=438/439`，`draft=1`、`deleted_at=NULL`），说明当前清理验证只按自建 marker 搜索，无法发现无标题/未提交草稿页，存在清理一致性红线风险；多 Agent 超时后子 Agent 与主 Agent 并发操作同一站点还产生了额外草稿副作用。
- 因此 QTY-02 实验臂按 Quality Bar v4 判定 **Fail**（质量分 80、数量 1.73×、清理不一致）；与单 Agent QTY-01 BookStack（55 条、96/A+、159.5m）及第 8 轮单 Agent 回归（24 条、质量 92、约 94m、320 browser_step）相比，多 Agent 没有收益且增加工具/浏览器调用与清理风险。


## 11. Codex 原生 Subagent 实验（2026-12-29，R4，修正版）

**修正说明**：前一版多 Agent 实验误将 Codex 原生 `multi_agent` 关闭（`CODEX_FEATURE_DISABLES`），实际仅测试了平台 MCP `run_specialist` 同步委派；该结论只适用于平台委派实现。随后修复并启用 Codex 原生 `multi_agent_v1`（`multi_agent = true`），补充 `_meta.threadId`/`itemId` 处理、原生子线程独立 browserKey 与只读强制，使用全局实验臂 `REINTEST_MULTI_AGENT_ARM=native` 保证首轮即启用（避免草稿项目名导致首轮未识别实验臂）。

### EXP-MA-NATIVE-BookStack-R4（真实 Codex 原生 Subagent）

- 项目 `8ad807f3-0fe5-46a1-8de3-05450162b0ce` / 会话 `ed4be06a-f0a1-467c-a47d-c3be098ad020`；全新 thread，`experimentArm:"native"`，`multi_agent = true`；平台 MCP `list_agents/run_specialist` 调用 0。
- 原生调用：`native_spawnAgent` 4 次（4 个独立原生子线程）、`native_wait` 4 次（全部收到完整结构化结果并被主 Agent 消费）、`native_closeAgent` 4 次；子 Agent 探索总耗时约 3m54s（无超时），只读保护拒绝 2 次 browser click，未产生残留。
- 结果：inventory 11 实体；行为 30 条（29 verified / 1 blocked）；cleanup verified 且独立 DB 复核无残留；13 条用例（plan v4 applied，聊天/plan/DB/文件一致）；质量分 **87/B**、零红线；数量 1.18× 未达 5×。
- 耗时 **31m26s**（约为单 Agent 第 8 轮 94m26s 的 1/3），tools 207、browser 142、browser_step 292。
- 关键观察：第一阶段原生并行只读探索真正生效且结果被消费；第二阶段原生 map-reduce 起草**未触发**（模型在清理后未 spawn 第二波子 Agent，直接自行起草），导致 verified 行为/场景数较少（29/13），数量未达标；低数量归因主因为探测深度不足 + 第二阶段未执行，而非拆碎/凑数。

### 对比结论（BookStack）

| 方案 | 用例 | verified 行为 | 耗时 | 质量 | 清理 | 多 Agent 实际情况 |
|---|---:|---:|---:|---|---|---|
| 单 Agent（round8 post-fix） | 24 | 43 | 94m26s | 92/质量达标但数量2.18× | verified | 无 |
| 平台 MCP 委派（EXP-MA-BOTH） | 19 | 39 | 74m13s | 80 + 清理一致性红线 Fail | 状态 verified 但 DB 残留 2 草稿 | 4 discovery 同步超时 600s，结果未消费，planner=0 |
| **Codex 原生 Subagent R4** | 13 | 29 | **31m26s** | 87/B，零红线 | verified 且 DB 复核无残留 | 4 原生 discovery 成功、结果被消费；第二波 drafting 未触发 |

**当前结论**：Codex 原生 subagent **可用且并行探索明显提速**（同数据集约 1/3 墙钟、结果回收成功、无超时和残留），但当前实验结果中**没有证明它能提量/提质**——主要原因不是原生调度失效，而是第二阶段 map-reduce 起草未被模型执行、主 Agent 探测深度/场景数量不足。下一步若要验证原生多 Agent 的提量/提质价值，必须用确定性阶段闸门/指令强制第二阶段并行起草（并覆盖更多行为探测），再与单 Agent 对比；在此之前不能宣称多 Agent 已全面更优，也不能用旧平台委派失败否定 Codex 原生能力。
