# Reintest

TestSprite 的 Web 端复刻，前后端完全分离：React SPA 只通过 REST/SSE 调后端；后端 API/Agent/Runner 独立进程、独立部署。

用户文档（简体中文，TestSprite Web Portal 式细粒度）：[`packages/docs/web-portal/README.md`](packages/docs/web-portal/README.md) —— 面向试用/最终用户与实施同学；维护者规范见 [`AGENTS.md`](AGENTS.md)；内部研究与验收记录见 `docs/optimization/`、`docs/test-datasets/`（保留不动，不代表当前产品规格）。

## 目录

```
frontend/            React 19 + Vite + Keycloak SPA（只依赖 HTTP API）
backend/
  api/               Fastify + TypeBox + Drizzle + SSE
  agent/             Codex App Server 会话运行时 + MCP 工具桥 + Browser Use 探索桥
  runner/            Playwright 脚本执行器（Python 引擎）
  db/                Drizzle schema / migrations（仅后端）
packages/
  shared/            前后端共享的纯类型/常量（不含服务端实现）
  docs/              文档工作区（pnpm workspace 包 @reintest/docs；见 packages/docs/README.md）
    web-portal/        用户文档（试用/最终用户与实施同学，从这里开始）
    site/ scripts/     文档站主题与构建/预览脚本（生成 packages/docs/dist）
sandbox/             会话沙箱镜像与部署说明（每会话一个容器，挂载会话工作目录；详见 sandbox/README.md）
docs/                内部研究、测试数据集与实验输出（不随产品发布）
  optimization/        内部研究、竞品拆解与验收档案（可能过期）
  test-datasets/       内部 QA 测试目标数据集
  experiments/         本地实验输出（当前未纳入版本库）
```

## 前后端边界

- `frontend` 不 import `backend/*`，只使用 `packages/shared` 里的类型与常量。
- `backend` 不 import `frontend`；通过 `WEB_ORIGIN` 做 CORS allowlist。
- 前端构建产物是静态文件；API/Agent/Runner 独立容器，互不耦合。
- 认证：前端 `keycloak-js` 拿 Bearer token；后端 `jose` + JWKS 校验。

## 当前状态

- 认证与基础：Keycloak 登录（`keycloak-js`）、后端 JWT/JWKS 校验、工作区 / 项目 / 环境管理、Gitea 仓库快照与会话工作区同步。
- 会话与 Agent：Codex App Server 会话运行时与 SSE 事件回放；测试生成与修复采用单主 Agent + 工具 + skill 里程碑循环（清单→安全写入行为验证→清理闸门→理解闸门→用例编写→覆盖审计；状态由 record_inventory/record_behaviors/record_cleanup/record_understanding/get_test_design_status 维护），可经 Codex 原生只读子 Agent 按需并行调查/起草，通过进程内 MCP Streamable HTTP 暴露平台工具，浏览器探索由 Browser Use 1.0 驱动；交互层支持 Google A2UI v1.0 声明式问题/摘要卡片。旧的多 Agent 专项定义（discovery/planner/healer 等）与 Evidence Brief 链已移除；支持项目级项目记忆（`project_context`：启用中的已验证条目每轮以摘要索引注入提示词，Agent 新提交的条目需人工确认后生效）。`/settings → Agent` 可编辑每个 Agent 的 Soul、工具、子 Agent 与独立模型（默认继承 `LLM_MODEL`），模型列表从 `LLM_BASE_URL` 动态发现，支持恢复默认、启停、版本冲突检测与审计；会话右侧面板提供设置 / 探索 / 计划页签，对话栏实时展示 Agent 运行状态、思考过程与步骤轨迹。
- 测试计划与用例：对话式提问 / 计划提案 / 确认与拒绝、计划版本 diff 与 apply、表单 / YAML 双视图编辑、测试用例列表与详情。
- 测试运行与证据：默认由运行时浏览器 Agent 直接按自然语言步骤执行（`REINTEST_EXECUTION_MODE=script` 时才回退到生成并校验 Playwright Python 脚本的旧链路）；runner 实时落库步骤、截图、HTML、元素触碰与视频，运行详情提供列表 / 地图 / 运行调度三视图、SSE 刷新与 HTML 报告，代码页为运行时动作轨迹导出的只读复现代码。
- 修复闭环：运行页「让 Agent 看看」与对话入口共用主 Agent 同一循环；平台准备层只产出确定性失败分类、证据、请求级轮次预算与用例级锁，主 Agent 先读运行证据、必要时复现，再修订用例和脚本并以计划提案待人工确认，应用并运行后自动验证。
- 文档：维护者/架构规范见 [`AGENTS.md`](AGENTS.md)，会话沙箱见 [`sandbox/README.md`](sandbox/README.md)；用户手册见 [`packages/docs/web-portal/README.md`](packages/docs/web-portal/README.md)。`packages/docs/` 是 monorepo 内的独立文档工作区（pnpm workspace 包 `@reintest/docs`，见 [`packages/docs/README.md`](packages/docs/README.md)）：`pnpm docs:build`（需 `pandoc`）生成 `packages/docs/dist/`，`pnpm docs:dev` 可在 `:36014` 独立预览；前端 `Vite` 插件把 `packages/docs/dist` 挂载到 `/docs/` 并在生产构建时复制到 `frontend/dist/docs`。含 26 张实机截图与 4 支带配乐/字幕的演示短片；内部研究/验收记录见 `docs/optimization/`。
- 首页看板：首页（`/`）为测试质量看板（每 2 秒轮询 `GET /v1/dashboard/overview`），展示近 7 天通过率 / 失败用例 / 疑似不稳定 / 运行趋势 / 需要关注 / 最近运行 / 进行中 / 项目果园与项目列表，并支持项目/运行抽屉（点击查看逐条用例结果 `GET /v1/dashboard/executions/:executionId`）；接口支持 Bearer Token 或工作区 API 密钥（`X-API-Key`）鉴权，会话仅展示当前账号可见内容。

## 本地开发

```bash
cp .env.example .env    # 填入真实 key/token，不要提交
docker compose -f docker-compose.redis.yml up -d   # 本机 Redis（REDIS_PASSWORD）
pnpm install
pnpm db:migrate
pnpm dev:api           # :36023
pnpm dev:web           # :36013（同时把 packages/docs/dist 挂载到 /docs/，文档变更自动重建）
pnpm docs:dev          # 可选：文档工作区独立预览 :36014（等价 pnpm --filter @reintest/docs dev）
pnpm dev:agent         # BullMQ agent.run/codegen.run/heal.request worker
pnpm dev:runner        # BullMQ execution.run/execution.chain worker
docker build -t reintest-sandbox:local sandbox/   # 首次或 sandbox/Dockerfile 变更后
pnpm check:agents      # Agent 定义/工具/Provider 配置检查
pnpm check:session-acl # 会话只对创建者可见
pnpm smoke:workspace   # 真实 Gitea 克隆进会话目录
pnpm smoke:sandbox     # 会话沙箱隔离与写入
pnpm smoke:cdp         # CDP 导航/点击/截图
pnpm test:integration  # 以上集成检查
pnpm test              # typecheck + 静态检查 + plan 测试
```

Web 必须通过与 Keycloak `reintest` client 已配置的 redirect URI 一致的地址访问（即 `WEB_ORIGIN` 对应的前端地址）。

`pnpm db:migrate` 必须先于 API / Agent / Runner 启动；Agent worker 启动时会预检 schema，缺列会直接退出并提示迁移。

共享 Postgres 时用 `PG_POOL_MAX`（应用连接池，默认 16）控制连接数；任务队列使用 Redis + BullMQ（`REDIS_URL` / `REDIS_PASSWORD`），不再占用数据库连接。避免多服务/多副本重启时触发 “too many clients”。

多用户并发：`AGENT_CONCURRENCY` 是每个 agent 副本的并发会话数（默认 5）；`docker-compose.agent.yml`
提供 4 副本 × 5 = 20 个会话真并行的部署片段。同一会话仍由 PostgreSQL advisory lock 串行化。
会话代码目录、沙箱、浏览器上下文都按 `sessionId` 隔离，会话读取边界是 `agent_sessions.user_id`。
机制与部署（Docker socket proxy、工作目录同路径挂载）见 [`sandbox/README.md`](sandbox/README.md)。

## 约定

- 代码只放在 `frontend/`、`backend/`、`packages/`；设计与竞品文档只放在 `docs/`。
- `.env`、Gitea token、LLM key、DB 密码只放服务端；不写进前端、日志或提交。
- 未经明确要求不执行 `git add/commit/push`。
- 用户可见行为、界面文案、默认值/限制或环境变量变化时，同步更新 `packages/docs/web-portal/` 对应页面；内部研究/数据集保留在 `docs/optimization/`、`docs/test-datasets/`、`docs/experiments/`。
