# Runner 执行引擎（Playwright + LLM Agent）

2026-12-09 起，`backend/runner` 不再使用 Midscene Test。网页测试执行改为与竞品公开文档一致的
**Playwright + Python** 技术栈（TestSprite 文档：“generated Playwright + Python”），并由 LLM Agent
逐步决定点击/填写/跳转/断言。

## 结构

- `backend/runner/src/worker.ts`：消费 pg-boss `execution.run`；加载测试账号、登录并生成
  Playwright storageState；启动 Python 引擎；把引擎 stdout 的 NDJSON 实时写入
  `result_steps` / `execution_touches` / `artifacts`。
- `backend/runner/engine/run_case.py`：Playwright Chromium；每步观察 DOM（可见文本 + 带索引的
  可交互元素），调用 LLM 输出结构化动作；断言步骤由 LLM 判定；每步保存 HTML 快照与截图；
  context 录制 webm 视频；失败时生成 Error / Cause / Fix。
- `backend/runner/src/auth.ts` / `secret-crypto.ts`：解密环境测试账号（AES-256-GCM），
  执行确定性的表单登录并捕获 storageState。支持同源表单登录；SSO、验证码、两步登录暂不支持。
- `backend/api/src/routes/executions.ts`：返回步骤（含页面 URL/标题/快照路径）、touches、
  failureError/Cause/FixPrompt；提供步骤快照、touch 截图、视频/报告 artifact 的鉴权下载。

## 实时过程

- 引擎每完成一次动作/断言发出 `touch` 事件，每步开始/结束发出 `step` 事件；
  worker 串行写库，运行页每 2.5 秒轮询即可看到进度、页面 URL、touch 数、最新截图缩略图。
- Run 详情：运行中显示进度条/耗时；地图视图按 touch 访问的页面构建节点与边，右侧 Tests
  面板按用例集分组显示状态和缩略图；点击用例打开步骤报告（HTML 快照 iframe、截图、视频、
  代码、Error/Cause/Fix、复制修复提示词）。
- 运行完成后生成运行报告弹窗（通过率、失败问题、修复提示词）。

## Agent 编排（对应竞品 Discover → Plan → Generate → Execute → Analyze → Heal → Report）

- `backend/agent/src/session.ts`：平台编排器（orchestrator）通过 `run_specialist` 把任务交给
  隔离内存会话中的专用角色，采用 Playwright Test Agents 的三角色管线：
  `discovery`（读页面/仓库）→ `planner`（🎭 planner，探索应用并输出 Markdown 式计划，
  经 `propose_test_plan` 落为计划 IR）→ `generator`（🎭 generator，把计划转成可执行
  Playwright Test 代码，并按实时页面校验选择器/断言）。`healer`（🎭 healer）合并了原
  analyzer+healer：先基于运行证据归因，再回放失败步骤、检查当前 UI、修复 plan/code；
  产品真坏时保持断言失败而不是改测试掩盖。每个角色只拿到自己的工具子集，结束后销毁会话，
  只把结论回传给编排器。
- `backend/api/src/codegen.ts`：代码页的生成接口同样以 🎭 generator 身份工作，输入计划步骤与
  最近运行证据，输出同步 Playwright + pytest 脚本。
- `backend/agent/src/tools.ts`：`get_run_context` 读取最近/指定运行的用例状态、
  Error/Cause/Fix、实际步骤与产物；`healer` 可据此分析，不靠猜测。
- 执行与报告由平台负责：runner 执行、API 落库、Run 页与用例详情页展示；编排器不假装运行测试。
- 已实测：`get_run_context → run_specialist(healer)` 返回引用真实 run id/步骤/错误的结论。

## 多模态

- 引擎在动作决策、断言判定和失败分析时，会把当前页面截图（JPEG）与 DOM 文本一起发给
  OpenAI 兼容接口的 `image_url` content；模型配置为多模态 `DeepSeek-V4.1-Flash-1017`。

## 已知限制

- 动作决策以 DOM 文本/索引为主，辅以截图；复杂 canvas/纯图片交互仍可能失败。
- SSO、CAPTCHA、两步/OTP 登录不支持，会将该用例标记为 `environment_issue` 并写入中文失败原因。
- 每次用例单独启动浏览器并登录；大套件可后续复用 storageState/video 优化。
- 旧 Midscene 生成的 `backend/runner/generated` 仅历史残留，不再使用。
