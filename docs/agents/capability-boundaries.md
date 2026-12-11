# Agent、Skill、平台的能力边界

这份文档回答一个具体问题：**“页面探索 / 像素截图 / 元素集定位 → 写 Playwright Python 脚本”这件事，应该放在 Agent、Skill，还是平台里？**

结论：**分三层，不能只靠 Skill。**

## 1. 三个概念

### Agent（运行时 + 工具 + 提示词）

Agent 是真正“能做事”的执行体。在 Reintest 里由以下部分组成：

- **soul**：角色、目标、边界、工作方式（系统提示词）；
- **tools**：Agent 能调用的平台工具，例如 `read_web_page`、`browser_open`、`browser_click`、`browser_read`、`get_run_context`、`get_project_context`；
- **model**：当前 Agent 使用的模型；
- **subagents / orchestration**：主 Agent 如何委派；
- **runtime**：Pi SDK 的会话、工具循环、事件流。

Agent 的能力来自“模型 + 工具 + 运行时循环”。没有浏览器工具，Agent 只能空想；没有模型决策，工具也不会自己组合。

### Skill（可复用的任务标准）

Skill 是**知识/规范/格式/检查清单**，不是执行单元。它回答：

- 输入长什么样、输出必须长什么样；
- 什么算好，什么算坏；
- 有哪些硬性约束和反模式；
- 修改时如何保留意图、如何不削弱断言。

Skill **不能**：

- 启动浏览器；
- 截图或读取 DOM；
- 点击/填写页面；
- 拿到真实元素坐标或可访问名称；
- 运行生成的 Python 脚本；
- 保存文件、调用 API、查询数据库。

它只能影响“模型如何思考和如何写”，不能替代“模型实际去看”。

### 平台（编排 + 证据 + 执行 + 校验）

平台负责 Skill 和 Agent 都做不了的事：

- 创建隔离浏览器上下文；
- 执行一次探索/运行并把每步证据落库；
- 保存截图、HTML、视频、元素候选；
- 把证据传给脚本生成；
- 校验脚本结构/语法；
- 执行脚本、收集结果、重试/heal；
- 管理队列、超时、并发、权限。

## 2. 能力矩阵

| 能力 | Agent | Skill | 平台 |
| --- | --- | --- | --- |
| 选择“先看首页再点 Clients” | ✅ 决策 | ✅ 可规定方法 | ✅ 可编排固定流程 |
| 启动/关闭 Chromium | ✅ `browser_open`；无显式 close 工具 | ❌ | ✅ 生命周期管理 |
| 截图 / DOM / 可访问性树 | ⚠️ 部分：只返回 URL/title/heading/link/button/text preview；截图不进模型；无可访问性树 | ❌ | ✅ 截图/HTML 落库、回放 |
| 标记元素、拿 role/name/selector 候选 | ❌ Agent 侧没有元素清单工具 | ❌ | ✅ `execution_touches`（label/role/box/href） |
| 判断“这个按钮是 New Client” | ✅ 模型 | ✅ 可规定判断标准 | 提供证据 |
| 把自然语言步骤映射为脚本 | ✅ 模型/Agent 实际映射 | ✅ 提供标准/模板 | 提供证据与校验 |
| 规定脚本结构/断言/命名/禁用 API | ❌ 不应硬编码 | ✅ 核心职责 | ✅ 可做机器校验 |
| 运行生成的脚本 | ❌ 没有运行脚本的工具 | ❌ | ✅ 执行器 |
| 保存脚本/版本/锚点 | ❌ | ❌ | ✅ |

一句话：

> **Agent 负责“看和做”，Skill 负责“怎么想、怎么写”，平台负责“把证据、脚本、执行串起来”。**

## 3. TestSprite 的脚本为什么详细

从公开用例和生成脚本可以看到，TestSprite 的脚本不是“单次 LLM 直接写出来的”，而是先有一个浏览器探索阶段：

1. 打开目标页；
2. 实际点击/填写，观察 URL、标题、可见文本；
3. 记录每个可交互元素的 role、name、位置、候选 selector；
4. 截图/HTML 作为证据；
5. 再根据“自然语言步骤 + 元素证据”生成 Python 脚本；
6. 用脚本真实运行，失败后 heal。

其中第 1–4 步是 **Agent + 浏览器工具 + 平台** 的能力；第 5 步的“如何写”才是 **Skill** 的职责；第 6 步是平台执行器。

所以竞品脚本详细，不是因为提示词更长，而是因为**写脚本前有真实页面证据**。

## 4. Reintest 当前的分层

### 已有的 Agent 能力

- `browser_open`、`browser_click`、`browser_read`、`read_web_page`；
- generator 的默认工具集已经包含这些；
- **但要区分“有工具”和“工具够用”**：当前 `browser_read` 只返回 URL/title/heading/link/button/text preview，没有可访问性树、role/bbox/selector 候选；截图写到 UI/磁盘，但不作为 image content 回给模型。Agent 目前不能真正“看图选元素”。
- 运行器 `run_case.py` 本身也在真实浏览器里逐步执行，并产生：
  - `result_steps`（每步状态、实际动作、URL、标题、截图/HTML）；
  - `execution_touches`（元素标签、role、box、href、截图）。

### 已有的 Skill

- `natural-language-test-cases`：只规定用例格式、步骤、断言、数据、独立性；
- `playwright-python-test-scripts`：只规定脚本结构、定位器、断言、生命周期、锚点、反模式。

两个 Skill 都不包含工具名，也不负责“去页面看”。

### 已有的平台能力

- 运行器探索并落证据；
- `codegen-service` 读取最近运行的 `result_steps` / `execution_touches`，再调用脚本生成；**目前只传文本字段，截图/HTML 路径没有进入模型**；
- 脚本结构校验目前覆盖：`async def run_test`、`asyncio.run`、`async_api` 导入、`finally context.close()`、锚点数量/类型、每个 assertion 锚点后有 `await expect`；**尚未校验锚点字段完整性、禁用定位器模式，也没有 evidence-grounding 拒绝**。

### 当前的实现

- 运行器的历史执行证据（`result_steps` / `execution_touches`）由平台归一化后传给 generator Agent；
- `backend/agent/src/agents/codegen.ts` 为每个用例创建隔离的 Pi session，generator 通过 `save_test_code` 落库；
- `save_test_code` 做确定性校验：锚点数量/类型、async 生命周期、每个 assertion 锚点有 awaited `expect`、禁用 `wait_for_timeout`/`networkidle`/`time.sleep`/`asyncio.sleep`/`sync_api`/pytest/`.or_()`；
- `plan/apply` 按依赖链派发 `codegen.run`；脚本 ready 后才派发 `execution.chain`，runner 用 `run_script_case.py` 执行脚本；
- Code 页只读已保存脚本，不再在打开页面时触发单次 LLM 生成。

### 仍然存在的缺口

1. **首次运行前没有登录态证据。** generator 的浏览器工具没有测试账号会话，不能探索登录后的页面；第一次生成只能依据计划文本和页面公开信息，定位器准确率低于有历史证据的生成。
2. **证据不含截图/HTML。** 模型只拿到结构化文本与元素元数据，视觉信息尚未进入生成循环。
3. **`save_test_code` 的 evidence grounding 仍是提示词级约束**，还没有按 `allowedLiterals` 做机器级 literal 校验；当前只做结构和禁用 API 校验。

因此：

- 有历史运行证据时，脚本会复用真实 URL、标题、元素 role/name/label；
- 首次运行前生成的脚本会保守使用账户/页面已有的语义标签，并可能在第一次执行后由 healer 修正；
- “脚本先于结果”已由状态机保证：`execution.chain` 只在对应脚本保存后派发。

## 5. 推荐的完整链路

```text
自然语言用例
   ↓
[平台] 为每个 case 创建隔离浏览器上下文
   ↓
[Agent + browser tools] 按步骤探索：
   - 打开 URL
   - 点击/填写
   - 读取可访问性树/可见文本
   - 记录元素 role/name/候选 selector/box/截图/HTML
   - 记录每步前置状态与结果状态
   ↓
[平台] 保存 per-step evidence
   ↓
[Skill] 规定“如何把证据翻译成脚本”：
   - 语义定位器优先级
   - 断言必须内联
   - async 生命周期
   - 禁用 API
   - 失败/修复规则
   ↓
[Agent/LLM] 生成 standalone async Playwright 脚本
   ↓
[平台] 语法/结构校验、保存、按需执行
   ↓
[平台 + Agent] 失败证据 → heal → 再生成
```

## 6. 接下来应该落在哪一层

如果要把竞品的“探索后写脚本”补齐，正确做法不是继续加长 Skill，而是：

1. **平台**：提供 `codegen evidence` 数据结构和“先探索、后生成”的编排；
2. **Agent**：使用已有浏览器工具完成探索，记录元素候选与截图；
3. **Skill**：只规定“拿到这些证据后，脚本该怎么写”，并在缺少证据时明确要求 Agent 先探索，而不是猜 selector；
4. **校验**：平台可以逐步增加“每个 assertion 锚点后必须有 `await expect`”“无证据时不得声称已观测”等机器校验；目前只做了基础结构校验，尚未实现 evidence-grounding 拒绝。

### 不建议的做法

- 让 Skill 里写 `browser_click` / `read_web_page` 等工具名——Skill 不应耦合工具；
- 让 codegen 单次 LLM 自己“想象页面”——没有证据的 selector 必然脆弱；
- 在派发运行时后台预热脚本——证据尚未产生，只会生成猜出来的脚本。

## 7. 一句话划分

| 问题 | 归属 |
| --- | --- |
| 怎么打开页面、点哪里、看到什么元素、截图是什么 | **Agent + 工具 + 平台** |
| 用例格式、步骤粒度、断言标准 | **Skill（natural-language-test-cases）** |
| 脚本结构、定位器策略、async 生命周期、禁用 API | **Skill（playwright-python-test-scripts）** |
| 证据落库、脚本校验、执行、重试、并发 | **平台** |
| 先探索再写脚本的流程顺序 | **平台编排 + Agent 执行** |
