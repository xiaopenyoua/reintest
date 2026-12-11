# 自动化测试与验证能力记录

> 日期：2026-12-10  
> 目的：记录改造前已有的自动化能力、本次新增的可重复检查，以及仍需外部环境的手工/集成验证。

## 1. 改造前已有能力

| 能力 | 命令 | 说明 | 状态 |
| --- | --- | --- | --- |
| 全仓类型检查 | `pnpm -r typecheck` | shared / db / api / agent / runner / web 各自 `tsc --noEmit` | 可重复 |
| Pi Agent SDK 冒烟 | `pnpm --filter @reintest/agent smoke` | 内存会话 + `echo` 工具，真实 LLM 调用 | 已实测通过（2026-12-09） |
| Midscene E2E 冒烟 | `pnpm --filter @reintest/runner smoke` | TodoMVC 2 条用例（确定性 Node + AI 用例），需 `MIDSCENE_*` 模型配置 | 2026-12-07 记录 2/2 通过 |
| Runner 类型检查 | `pnpm --filter @reintest/runner typecheck` | Python 引擎 + TS worker | 可重复 |
| Gitea 冒烟 | `pnpm --filter @reintest/api smoke:gitea` | 需 Gitea token/网络 | 外部依赖 |
| 无登录 UI 预览 | `pnpm dev:web` + `?preview=1` | 复刻页面与交互的视觉回归入口 | 手动 |

> 说明：仓库原本没有 Vitest/Jest/Playwright Test 配置，没有 `test` 脚本，也没有 CI。上述是改造前可用的全部自动化能力。

## 2. 本次新增的可重复检查

### 2.1 Agent 定义结构检查

```bash
pnpm check:agents
# 等价于 pnpm --filter @reintest/agent check:agents
```

覆盖：

- 5 个内置 Agent 的 key 唯一、恰好一个 orchestrator；
- 默认 orchestrator/specialist 的编译后 system prompt 与 soul 逐字节一致（防止提示词漂移）；
- 默认 `run_specialist` 描述保持 HEAD 的 Playwright Test Agents 文案；
- soul 非空；工具全部属于 `AGENT_TOOL_CATALOG`；
- 子 Agent 引用存在且非自引用；
- 17 个平台工具工厂与目录一一对应；
- planner 注入 `natural-language-test-cases`，generator 注入 `playwright-python-test-scripts`，healer 同时注入两者；skill 文件可读取且内容不包含任何 agent 角色名。

### 2.2 调度事件解析检查

```bash
pnpm check:dispatch
# 等价于 pnpm --filter @reintest/web check:dispatch
```

覆盖：

- 新格式：主 Agent + planner 子 Agent，工具事件按 `agentRunId` 归属；
- 旧格式：`run_started` + `run_specialist` 合成主/子节点；
- 多 turn：解析保留两个 root（UI 只渲染最近一个 turn）；
- 中断：没有 `agent_run_finished` 的 run 在 `run_finished` 后被标记 error，工具被收尾；
- 乱序：`tool_end` 先到也能生成带 detail 的完成工具。

### 2.3 数据模型迁移

```bash
pnpm db:generate     # 不应产生新的 diff
pnpm db:migrate      # 部署前置；0017/0018 为加法迁移
```

已应用到本地开发库：`agents` 表、`agent_sessions.runtime/runtime_session_id/agent_snapshot`、3 个 JSONB/runtime CHECK 约束。

## 3. 本次执行过的集成验证

> 2026-12-10 架构变更补充：脚本生成改为 generator Agent + `save_test_code`，执行改为 `run_script_case.py`；plan apply 按依赖链派发 `codegen.run`，脚本 ready 后才派发 `execution.chain`。以下新增验证用于该链路。

| 验证 | 方式 | 结果 |
| --- | --- | --- |
| 调度链推断 | 合成用例：显式 `dependsOn`、同一资源写操作、`isolationScope=auth`、只读独立用例 | 输出 `["A","B"],["C","D"],["E"],["F","G"]`，独立用例不被错误串行 |
| 先写脚本后出结果（首次生成） | 清空 2 条用例的 `generated_code`，走 `codegen.run → execution.chain` | 脚本落库时间早于结果写入；runner 执行生成脚本；未出现“结果先于脚本” |
| 已有脚本复用 | 3 条用例保留脚本，只派发 codegen/execution | codegen 不再调用模型，立即进入 `execution.chain`；3 条结果在秒级完成 |
| 脚本链并发 | 7 条已生成脚本的用例在目标环境执行 | 独立 chain 由 3 个 runner worker 并发；单条脚本失败映射到对应结果，不阻塞其他 chain |
| 本地化标签补全 | 证据含 `「儀表板」，即 Dashboard`、`「客戶」，与「Clients」` | `save_test_code` 把精确英文 locator 重写为双语 regex；本地/目标实例的中英文界面都可匹配 |
| 脚本失败步骤落库 | 失败脚本 + traceback 行号 | `run_script_case.py` 通过 traceback 定位最近的 `@@ts-step`，之前的步骤标 passed、当前步骤标 failed；runner 在结算结果前 await 事件写入，避免步骤丢失 |
| 脚本语义哈希复用 | `caseSemanticHash`：空白变化、步骤/标题/描述变化、priority 变化 | 空白与 runtime knobs 不改变 hash；步骤/标题/描述变化得到新 hash；plain rerun 复用不调模型 |
| 真实脚本执行取证 | 本地 `nav-clients` + `dashboard-stats-blocks`，两用例均已有脚本，走 codegen 复用 + `execution.chain` | 2 条通过；总耗时 17 秒；8 条 `execution_touches`，8 张步骤截图，2 个 `.webm` 视频；地图/回放数据完整 |
| Runner 注入自测 | 合成 example.com 脚本成功与失败各一次 | 成功：2 touches、JPEG+HTML、候选元素、video、steps passed；失败：1 touch、步骤映射正确、failureClass=test_fragility |
| Playwright 导入归一化 | 合成 `import playwright` + `playwright.async_api.*` 脚本 | 注入层自动补 `from playwright import async_api`，脚本可执行 |
| 多环境选择 | 项目添加第二个环境后：`plan/apply` 不传环境返回 400 `environment_required`；传第二环境执行 | 400 正确；执行记录 `environment_id` 为第二环境；第二环境配置账号后脚本执行通过并产生 4 条 touches |
| 多环境运行入口 | 测试用例列表（运行选中/全部运行）与编辑测试计划（应用并运行）点击运行 | 两个入口都弹出环境选择弹窗；选择后执行记录对应 `environment_id`；聊天页和单用例页不再显示额外环境选择器 |
| Agent 环境上下文 | `loadEnvironmentContext` 读取会话环境、变量与加密账号 | 系统提示包含环境名、Base URL、登录 URL、测试账号用户名、`${TEST_PASSWORD}` 占位与脱敏变量；不包含明文密码 |
| 环境编辑弹窗 | 设置 → 环境：查看列表、点击行/编辑、新建、修改 URL、账号、自定义变量、删除 | 与竞品一致的表单；保存后列表/数据库同步；账号密码加密；删除有自定义确认框 |
| 对话管理环境 | 临时会话含测试账号 → `update_environment` 创建/更新环境 | 环境落库、变量保存、账号密文可解密、`agent_sessions.environment_id` 指向该环境、工具结果无明文 |
| 环境变量进入运行 | runner 读取 execution 的环境变量并注入脚本子进程 | 合成脚本断言 `os.environ["SMOKE_ENV"]=="ok"`，runner 返回 passed；旧引擎 `${KEY}` 同样解析 |
| SSE 实时刷新 | `GET /executions/:id/live`（临时 API key） | 收到 `hello` 与 `snapshot`；完成后连接关闭 |
| 自动相机/地图 | 新页面 touch 出现后 | 地图节点按 dagre 排列；新节点触发 focus；2.8s 后 fit-all；活动标签与底部动作条出现 |
| 运行报告/统计 | 完成一次运行 | `report.html` 产物存在，`executions.stats` 写入 passed/failed/blocked/total/passRate |
| 登录态复用 | 同一 execution 多用例 | 预登录 Promise 按 executionId 复用，第二次用例不再执行 SSO 登录 |
| Agent 浏览器登录 | 临时会话绑定 Default 环境后 `openBrowser(baseUrl)` | Keycloak 登录成功，标题为 Reintest、H1 为欢迎页，不是 Sign in |
| 对话账号自动入库 | 临时会话含“账号：xxx 密码：xxx” → `create_project` → confirm | pending 参数只含 AES-GCM 密文；卡片显示“已从对话读取密码”；确认后 `secrets` 可解密、`agent_sessions.environment_id` 已写入；事件/结果无明文 |
| SSO 登录 | 登录地址跨域跳转 Keycloak 的 runner 预登录 | 不再中止跨域主框架导航；登录后生成 storage state（需目标应用可用时手工复跑） |
| 脚本生成超时/回退 | 单用例真实生成 227 秒；默认预算调整为 420 秒、并发 6 | 生成成功；模型只把代码写在回复里时，codegen 从 fenced Python block 提取并调用 `save_test_code` 回退保存 |
| 单用例/批量运行环境 | `/test-cases/:key/run` 传 `environmentId` | execution 记录对应环境，脚本模式通过 |
| 对话账号密码保护 | 临时 pending `create_project` 只含 username，调用 confirm | 400 `test_account_password_required`，不再静默创建无账号环境 |
| 会话真删除 | UI 自定义 ConfirmDialog 删除临时会话（DB 行 + 事件 + 本地 Pi 文件 + exploration 目录） | 全部删除；侧栏移除；不使用 `window.confirm` |
| 前端运行时 | 浏览器打开 Reintest 首页控制台 | 仅 Vite debug，无 `node:crypto` externalized 错误；构建产物无 `node:crypto` |
| 类型/结构门禁 | `pnpm test` | shared/db/api/agent/runner/web typecheck、`check:agents`、`check:dispatch` 全部通过 |

| 验证 | 方式 | 结果 |
| --- | --- | --- |
| 默认 soul/工具与 HEAD 逐字节一致 | 临时脚本读取 `git show HEAD:backend/agent/src/session.ts` 对比 `DEFAULT_*` | 一致（orchestrator 5733 字符；4 个 specialist 与 ROLE_TOOLS 全同） |
| workspace 幂等种入 | `loadWorkspaceAgents(workspaceId)` | 5 个 Agent，orchestrator + 4 specialists，工具数 17/7/8/9/9 |
| 子 Agent 事件链 | 临时 session + 自定义 echo 子 Agent + `runSubagent` | `agent_run_started → tool_start → tool_end → agent_run_finished`，tool 事件 `agentRunId` 正确 |
| 主 Agent worker 全链路 | 临时 session + pg-boss `agent.run` + 真实 worker | 事件序列完整，session 状态 `idle`，runtime `pi`，snapshot 含 configHash + 5 个 Agent |
| Agents API 端到端 | 临时 API key + `GET/PATCH/POST/DELETE`（API 起在 36024） | 5 个内置 Agent；v1→v2 更新、过期版本 409、reset 恢复；A→B→A 子 Agent 环 400；内置删除 409；自定义创建/删除 200 |
| 动态模型目录 | `GET /agents`（`LLM_BASE_URL` 指向 7001 网关） | `discovery=ok`，从 `10.36.240.2:7001` 获取 `DeepSeek-V4.1-Flash-1017`；首项为“默认模型（...）”，含刷新 |
| 每个 Agent 独立模型（持久化） | PATCH planner `model=DeepSeek-V4.1-Flash-1017` | 保存成功、`version` 递增；`reset` 恢复为 null（继承默认） |
| 每个 Agent 独立模型（真实执行） | 临时 Agent `model=qwen4-35b`，`LLM_BASE_URL=http://10.36.240.2:4000` | echo 调用成功并返回 `model ok`，证明 Agent 自己的 model 生效、provider 地址来自配置 |
| 前端构建 | `pnpm --filter @reintest/web build` | 通过 |
| 预览 UI | browser-skill（`?preview=1`） | Agent 编辑器 5 个定义、工具分组、编排图；项目页无调度 tab、会话页有「Agent 调度」并能渲染动画图 |
| 测试账号写入链路 | 临时 Fastify `inject`：draft project + session + pending(`create_project` 仅带 username) → confirm 时传 `overrides.testAccount.password` | 200/202；`environments.auth_type=basic`；`secrets` 写入 username/password（AES-GCM 可解密）；`pending_actions.args`/`result`/`session_events` 均无明文密码；draft 变为 created；重复 confirm 不新建项目、不重复 enqueue；临时数据已清理 |
| 运行器登录上下文 | 真实 BookStack `http://localhost:8080` + 已存账号 | 存储账号可登录并生成 storage state（2 cookies）；匿名 AUTH 用例不注入登录态，内容用例注入后断言页头 Books/Shelves/Settings/Admin 通过 |
| 计划占位符替换 | 真实 BookStack：`${BASE_URL}`、`${BOOKSTACK_ADMIN_EMAIL}`、`${BOOKSTACK_ADMIN_PASSWORD}` | 提示词中凭据被规范化为 `${TEST_USERNAME}`/`${TEST_PASSWORD}`，仅在 Playwright `fill` 时解析为真实值；登录成功，事件与步骤描述保留占位符，不泄露密码 |
| 登录凭据不进入 LLM | 捕获日志/事件检查 | ACTION/ASSERT 提示仅含 `${TEST_*}`；密码输入框在观察快照中显示为 `(value hidden)`；无明文凭据写入事件、步骤或结果 |
| 代码生成与缓存 | 真实 LLM：`startCodeGeneration` 生成脚本，含每个计划步骤的 `@@ts-step`；再次请求命中缓存 | 通过 Python 语法 + 结构校验（锚点数量/类型、`await expect`、async 生命周期、禁用 API）；代码路由 POST/GET 均 200，缺失用例 404 |
| 竞品用例 Skill 回测 | `pnpm test:skill`：12 条 TestSprite 自然语言用例，逐条 fresh-context 调用 `generatePlaywrightCode`，不提供竞品脚本 | 12/12 生成；每条 anchors 与计划步骤数一致；均有 `async def run_test` + `asyncio.run`；0 个 `asyncio.sleep`、0 个 XPath 主定位器；语法全部通过；报告见 `docs/agents/competitor-test-set/skill-regression.md` |
| 竞品测试集整理 | 浏览器逐条阅读 TestSprite 12 个用例与脚本 | `docs/agents/competitor-test-set/` 保存 12 用例、10 个可导出脚本、规律与局限；2 个失败用例无导出脚本 |

## 4. 仍需手工/外部环境的验证

| 项 | 原因 | 建议 |
| --- | --- | --- |
| 多 Agent 并行使用不同模型 | 已验证单 Agent 指定模型；尚未在同一会话中让主 Agent 与子 Agent 分别用不同模型 | 在 4000 网关下给 planner 配 `qwen4-35b`、主 Agent 用默认模型，跑一次委派并观察请求 |
| 真实登录的 Settings 保存/重置/删除 | 需要 Keycloak 账号 | owner 登录后验证 version_conflict、runtime_unavailable、审计日志 |
| 长会话/并发会话 | 需要真实使用量 | 观察 SSE 回放与事件串行化；>10k 事件时再评估投影端点 |
| Midscene 冒烟复跑 | 外部模型与网络 | `pnpm --filter @reintest/runner smoke` |

## 5. 回归门禁建议

后续提交至少运行：

```bash
pnpm test          # = pnpm -r typecheck && pnpm check:agents && pnpm check:dispatch
```

或分别运行：

```bash
pnpm -r typecheck
pnpm check:agents
pnpm check:dispatch
pnpm test:skill     # 12 competitor cases -> fresh-context script generation
```

涉及运行时/工具改动时追加：

```bash
pnpm --filter @reintest/agent smoke
pnpm --filter @reintest/runner typecheck
```

涉及执行引擎或 UI 交互时追加 `pnpm --filter @reintest/runner smoke` 与 `?preview=1` 手工检查。
