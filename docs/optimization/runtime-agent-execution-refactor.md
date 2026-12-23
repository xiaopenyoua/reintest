# 运行测试底层重构：Runtime Browser Agent（2026-12-22）

## 背景

TestSprite 取证表明：其 `Code` 页展示的是单次运行后由 Agent 动作轨迹导出的 Playwright Python 代码，不是驱动运行的执行源。真实运行是浏览器 Agent 在页面中 observe → decide → act → verify，动作遥测驱动 Preview 回放、元素框选与 Map View。

Reintest 原“运行测试”以 `codegen.run` 预生成 Playwright 脚本为前置，再由 Runner 盲跑脚本；脚本生成质量、SPA 重渲染、动态元素和页面状态变化都会导致定位失败，且 Codegen 阻塞了真正的执行。

## 新架构（点击“运行用例”之后）

```text
POST /v1/projects/:projectId/test-cases/run
  → dispatchExecution(entry = single | selected | plan_apply | rerun | ...)
  → prepareDispatch: executionMode = "agent"（默认，可 REINTEST_EXECUTION_MODE=script 回退）
  → 直接下发 execution.chain（不再创建 codegen.run，不依赖 generated_code）
  → Runner worker (EXECUTION_CONCURRENCY)
  → run_agent_case.py（Runtime Browser Agent）
      observe: 页面 URL/title、可见文本、headings、全量可交互元素（role/name/label/
               placeholder/testid/href/options/box/viewport）、截图
      decide:  LLM 根据当前自然语言步骤 + 页面观察选择单个 JSON 动作
      act:     Playwright 确定性执行 click/fill/select/press/scroll/goto/back/wait
      verify:  断言由 LLM 基于真实页面观察 + 截图 + 运行期 toast 证据判定
      record:  touch（含 thought、locator、target box、before/after 截图、状态、重试）
               + grounding（pages/actions 增量） + step start/end
  → 落库 result_steps / execution_touches / executions.stats.grounding
  → 运行页：Map View（页面节点/touches/failed here）、探索过程（页面元素清单 +
     元素框选 + before/after 运镜回放）、Analysis/Run log
```

## 关键改动

### 1. Dispatch 改为 runtime agent 默认

- `backend/api/src/run-dispatch.ts`
  - `DispatchPolicy` 新增 `executionMode: "script" | "agent"`，默认 `agent`（`REINTEST_EXECUTION_MODE=script` 可回退旧链路）。
  - agent 模式跳过 `reuse_only` 脚本存在性检查，不创建 `codegen.run`，直接构造 `execution.chain`（`executionMode: "agent"`、`code: null`、携带 `caseTitle/caseGoal/steps`）。
  - `stats.dispatch.executionMode` 写入执行统计。

- `backend/queue/src/index.ts`
  - `ExecutionRunJob` / `ExecutionChainJob` 增加 `executionMode`、`caseTitle`、`caseGoal`。

### 2. Runner 接入 Runtime Engine

- `backend/runner/src/worker.ts`
  - 根据 `executionMode` 选择 `run_agent_case.py` 或旧 `run_script_case.py`。
  - Runtime job 注入 `caseTitle/caseGoal/steps/entryUrl/baseUrl/storageState/credentials/variables/redactValues`。
  - 新增 `grounding_init/grounding_update` 事件处理：增量写入 `executions.stats.grounding[caseKey].pages/actions`。
  - `touch` 事件扩展：`thought`、`locator`、`box`、`viewport`、`before/afterScreenshotPath`、`before/afterUrl`、`stepIndex/Description/Type`、`retryAttempt` 统一落入 `execution_touches.element_meta`。
  - 自动重试仅用于 script 模式；runtime 模式由引擎内部自愈重试。

### 3. Runtime Browser Agent Engine

- `backend/runner/engine/run_agent_case.py`
  - 真实 Chromium/Playwright 上下文（1920×1080、locale、storage state、入口导航重试）。
  - 完整可交互元素提取（含 `role`、`name`、`label`、`placeholder`、`testid/data-test`、`href`、`options`、`checked/disabled/expanded`、`box`、`inViewport`），并支持跨 frame/iframe 观察与定位（按 frame 偏移校正元素框，定位时在对应 frame 内执行）。
  - 运行时定位：
    - 优先当前观察的 `data-rt-id` 快照索引；
    - SPA 重渲染后回退语义定位（testid → label → placeholder → role+name → text → href → id → name → css）；
    - 多匹配按可见性和与观察框距离消歧，记录 `locator` 策略与 matchCount；
    - 动作失败自动重新观察并语义重试一次。
  - 动作执行：click/fill/select/press/scroll/goto/back/wait；滚动到目标；fill 后回读验证；click 失败重试时可强制点击；凭据占位符仅在 fill 边界替换；未配置账号时明确失败。
  - 断言：使用当前页面 + 运行期 MutationObserver 捕获的 toast/notification 历史判定；断言步骤如包含“返回列表确认”等导航诉求，允许最多 3 个准备动作后再判定。
  - 安全/稳定性：步骤/用例动作预算、连续重复动作熔断、运行时超时、凭据脱敏、异常也写 grounding 状态。
  - 事件输出：`grounding_init/grounding_update/touch/step/finish`，供 Runner 落库和 SSE 实时展示。

### 4. 前端运行页

- `frontend/src/components/RunGroundingTrace.tsx`
  - 根据 `entry.mode === "runtime"` 切换标题为“运行摸排与元素框选”，展示页面元素清单、元素框、before/after 帧、运镜播放。
- `frontend/src/components/RunPreparationLoader.tsx`
  - runtime 模式不再显示“派发脚本生成任务”，改为“派生运行时测试任务”。

### 5. Agent 架构与工作区定义同步

运行测试底层不再由脚本生成链驱动后，Agent 定义也同步调整为运行时模型：

- `packages/shared/src/agent-defaults.ts`（`DEFAULT_AGENTS_VERSION = 37`）：
  - Execution 系统默认 roster 为 `executor`（Execution · 运行时执行，Runtime Browser Agent 主 Agent）、`page-scout`（页面摸排）、`code-exporter`（运行后只读 Code 导出）；移除默认 `generator` / `script-fixer`，仅在 `REINTEST_EXECUTION_MODE=script` 时作为内置回退使用。
  - `executor` 的 soul 改为 observe → decide → act → verify 的运行时决策协议（JSON 动作、定位自愈、断言与失败分析），工具集移除 `save_test_code`。
  - 新增 `code-exporter` 只读工具集与中文 soul；新增 `runtime-browser-execution` skill 绑定到 `executor`。
- `backend/runner/src/worker.ts`：
  - 运行时任务从工作区 `agents` 表读取 `executor` 的 soul/model（`loadRuntimeExecutor`），以 `runtimeAgentSoul` 与 `RUNTIME_AGENT_MODEL` 传入 `run_agent_case.py`；未配置时回退内置默认定义。
- 工作区 `ensureWorkspaceAgents` 会将未定制的内置 Agent 滚动到 v37，并删除默认 roster 中已移除的旧内置 `generator` / `script-fixer` 行（用户定制行保留）。
- 验收时确认 Agent 设置页展示 11 个定义：8 个 authoring + `executor` / `page-scout` / `code-exporter`；`executor` 详情显示运行时 Agent 中文 soul 与 17 个只读工具。
- 重启后单用例冒烟（the-internet，复用既有自然语言用例）通过，记录 2 条 action touch 与 runtime grounding，确认新 runner 与 Agent 定义加载链路正常。

## 验收方式

新增 `scripts/acceptance/run_runtime_acceptance.py`：
- 复用数据库中已有的 project + applied plan version + 自然语言用例（不重新探索/规划，节省时间）；
- 通过 `POST /v1/projects/:id/test-cases/run` 以 runtime agent 模式派发；
- 轮询 execution 状态并记录每个 case 的 status、failureClass、duration、touches、grounding pages/actions；
- 输出 `docs/experiments/<name>/results.json` 与 `summary.md`。

运行命令示例：

```bash
python3 scripts/acceptance/run_runtime_acceptance.py \
  --projects all --cases-per-project 2 \
  --workspace runtime-acceptance-20261222 \
  --out-dir docs/experiments/runtime-acceptance-20261222
```

## 已完成的冒烟验证（2026-12-22）

- Invoice Ninja Demo（`https://react.invoicing.co/demo`）运行时 agent 单例：
  - `clients_create_with_prefixed_name`（创建客户、校验 toast/详情、删除、返回列表校验）通过，记录 12 个 action touch、完整 grounding；
  - 5 个只读用例批次 4/5 通过（1 个失败是当时 LLM 空响应，随后已增加 LLM 重试与超时保护）；
  - 运行页已验证：
    - Map View 显示运行时页面节点、touches 数、failed here、每用例失败摘要；
    - “探索过程”显示 RUNTIME EXPLORATION 标题、页面元素清单、元素框选、before/after 帧与运镜播放；
    - 用例页“预览”显示“运镜 · 元素框选”、Agent 操作步骤、运行日志。
- 仓库检查：`pnpm -r typecheck`、`pnpm check:agents`、`pnpm check:dispatch`、`pnpm test` 通过。

## 验收结果（2026-12-22，复用既有自然语言用例）

验收脚本：`scripts/acceptance/run_runtime_acceptance.py`
- 范围：全部 22 个数据集项目；每个项目从既有 applied plan version 中按步骤数分布取样最多 2 条用例；不重新探索/规划，直接通过 `/v1/projects/:id/test-cases/run` 走 runtime agent。
- 合并结果：`docs/experiments/runtime-acceptance-20261222/summary-merged.md`
- 合计：**20/44 通过（45.5%）**；记录 **287 条 action touch**；**42/44 个用例**产出页面/动作 grounding 轨迹。
- 通过项目示例：reinplan 2/2、saucedemo 2/2、the-internet 2/2、try-discourse 2/2、ghost-demo 2/2；Invoice Ninja Demo 复杂“创建客户→校验 toast/详情→删除→列表确认”单例冒烟通过。
- 失败分类：`test_fragility=10`、`environment_issue=7`、`agent_error=7`；**未出现以 locator timeout 为最终根因的失败**（运行期定位自愈把失败转为断言/步骤/环境/Agent 决策问题）。
- 验收过程中修复并回归验证的通用问题：
  - 原生 `alert/confirm` dialog 自动处理（the-internet 2/2 通过）；
  - 无目标 `press` / `reload` 支持（GlobalSQA refresh 用例通过）；
  - iframe/跨 frame 元素观察与定位（OpenEMR 不再缺 “New/Search” 可交互元素）；
  - pointer 风格可点击元素纳入页面元素清单（Grafana 时间快捷项）；
  - 询问步骤多页动作预算自适应（避免单步被 8 动作截断）；
  - LLM 请求超时与重试保护、toast MutationObserver 跨导航证据。

### 已知限制（如实说明）

- 验收为每项目最多 2 条取样，不是 684 条全量回归；但覆盖全部 22 个项目并验证了真实的运行数据链路。
- 仍有失败属于：测试用例预期与产品现状不一致（如找不到 3h 按钮、产品缺陷断言）、外站环境不可达/不稳定、需要登录但环境未配置账号（Dolibarr demo）、LLM 偶发空响应或 Agent 动作预算耗尽。
- 当前 Runtime Agent 仍依赖 LLM 动作/断言决策；未做视觉 grounding，复杂自定义组件仍可能需要更多动作预算或更精确的页面证据。

## 稳定性加固与竞品地图对齐（2026-12-22 续）

### 运行时引擎通用加固

- **列表操作确定性宏**：在自然语言步骤/断言之外补充通用列表交互原语，避免模型在相似控件上反复试错：
  - 按列表 Filter/Search 输入唯一定位记录，再点该行 `Actions` 菜单执行 `Delete`/`Restore`（严格限定当前页为列表页，排除 `/clients/<id>` 等详情页中的内嵌列表）；
  - 支持 `then delete ... from the <Page> page` 的链式清理（例如删除费用后再到 Clients 页删除客户）；
  - 多选 Lifecycle/状态筛选统一 `Reset → 选项 → Apply`，仅在列表页执行；
  - 断言要求记录“不再列出/无记录”且 Goal 包含 Cleanup 时，自动回到父列表页、按断言/前序步骤中的记录名完成清理并保留 Filter 状态；
  - 断言“客户成功恢复/成功消息”时，按用例前序步骤生成的唯一记录名找到准确行再点 Restore，避免恢复同列表里的其他记录；
  - 所有宏动作同样写入 `execution_touches` 与 grounding（含前后截图和 toast 捕获），地图/测试详情仍可回放。
- **表单输入自愈**：对数字/金额控件，`fill()` 后发现值与输入不一致时自动清空并用键盘逐字输入重试（修复如 `75.25` 被金额控件格式化成 `7.525` 的问题）。
- **Combobox 选择**：搜索型 combobox 先输入目标文本并等待异步选项，再点击可见 option；选择失败支持再次打开/箭头按钮兜底。
- **证据稳定性**：运行期 toast/通知通过 sessionStorage 历史跨动作保留，宏动作也会合并 alert 证据，保证刷新/切换页面后的断言仍能依据真实成功提示判定。

### 竞品地图交互对齐

- 运行中活动页面节点高亮；AutoCamera 跟随最新活动页面平滑聚焦，结束回全览；卡片点击仍只居中不改 zoom。
- 处理长链路：深度超过 4 列自动换到第二行区块，全览放大后节点/文字可读；节点连接改为自定义曲线边（含同排节点弧线）。
- 地图缩略图 blob URL 缓存、SVG 细线元素框选、非白色 shimmer 占位、点阵底色常驻，避免刷新闪烁与白屏。
- 右侧 Tests 面板、页面检查面板、并列测试详情 Tab、List View、录屏/步骤回放切换保留；运行页主 Tab 仅保留 列表视图 / 地图视图 / 运行调度。
