# Reintest

TestSprite 的 Web 端复刻，前后端完全分离：React SPA 只通过 REST/SSE 调后端；后端 API/Agent/Runner 独立进程、独立部署。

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
sandbox/             会话沙箱镜像（每会话一个容器，挂载会话工作目录）
docs/
  routes.md           前端路由契约
  agents/             Agent 架构、流水线、Skill、工作区与沙箱等实现文档
  parity/             竞品文档证据与计划 IR 说明
  TestSprite-*.md     竞品拆解与一页摘要
```

## 前后端边界

- `frontend` 不 import `backend/*`，只使用 `packages/shared` 里的类型与常量。
- `backend` 不 import `frontend`；通过 `WEB_ORIGIN` 做 CORS allowlist。
- 前端构建产物是静态文件；API/Agent/Runner 独立容器，互不耦合。
- 认证：前端 `keycloak-js` 拿 Bearer token；后端 `jose` + JWKS 校验。

## 当前状态

- 认证与基础：Keycloak 登录（`keycloak-js`）、后端 JWT/JWKS 校验、工作区 / 项目 / 环境管理、Gitea 仓库快照与会话工作区同步。
- 会话与 Agent：Codex App Server 会话运行时与 SSE 事件回放；测试生成默认采用单 Agent + 工具 + skill 里程碑循环（清单→安全写入行为验证→清理闸门→用例编写→覆盖审计，状态由 record_inventory/record_behaviors/record_cleanup/get_test_design_status 维护），通过进程内 MCP Streamable HTTP 暴露平台工具，浏览器探索由 Browser Use 1.0 驱动；交互层支持 Google A2UI v1.0 声明式问题/摘要卡片。同时保留 discovery / planner / healer 等专项 Agent 定义供失败修复等场景使用，支持项目级结构化上下文记忆（`project_context`，人工确认后注入提示词）。`/settings → Agent` 可编辑每个 Agent 的 Soul、工具、子 Agent 与独立模型（默认继承 `LLM_MODEL`），模型列表从 `LLM_BASE_URL` 动态发现，支持恢复默认、启停、版本冲突检测与审计；会话右侧面板提供「Agent 调度」实时投影。
- 测试计划与用例：对话式提问 / 计划提案 / 确认与拒绝、计划版本 diff 与 apply、表单 / YAML 双视图编辑、测试用例列表与详情。
- 脚本生成与执行：按调度链并发生成 Playwright Python 脚本（结构 / 锚点校验 + live smoke + 最多 2 次自动修复，语义哈希命中时复用脚本）；runner 执行脚本并实时落库步骤、截图、HTML、元素触碰与视频，运行页提供地图 / 列表 / 调度视图、SSE 刷新与 HTML 报告。
- 修复闭环：运行页「让 Agent 看看」与对话入口共用主 Agent 对话流程；平台准备层只产出确定性失败分类、证据、请求级轮次预算与用例级锁，由主 Agent 动态发现并委派专项 Agent；用例/脚本修订以计划提案待人工确认，应用并运行后自动验证。
- 架构与实现文档：Agent 架构见 `docs/agents/agent-architecture-v2.md`，脚本 / 执行流水线见 `docs/agents/pipeline.md`，Skill 标准见 `docs/agents/skills.md`，工作区与沙箱见 `docs/agents/workspace-and-sandbox.md`，前端路由见 `docs/routes.md`。
- 运行看板：首页（`/`）集成实时运行看板（React + Three.js，每 2 秒轮询 `GET /v1/dashboard/overview`），展示项目、活跃状态（会话对话中或测试运行中，10 分钟活跃窗口）、会话与用例运行并适配浅色 / 深色主题；点击运行卡片可查看开始时间与逐条用例结果（`GET /v1/dashboard/executions/:executionId`）。接口支持 Bearer Token 或工作区 API 密钥（`X-API-Key`）鉴权，会话仅展示当前账号可见内容。

## 本地开发

```bash
cp .env.example .env    # 填入真实 key/token，不要提交
docker compose -f docker-compose.redis.yml up -d   # 本机 Redis（REDIS_PASSWORD）
pnpm install
pnpm db:migrate
pnpm dev:api           # :36023
pnpm dev:web           # :36013
pnpm dev:agent         # BullMQ agent.run/codegen.run/heal.request worker
pnpm dev:runner        # BullMQ execution.run/execution.chain worker
docker build -t reintest-sandbox:local sandbox/   # 首次或 sandbox/Dockerfile 变更后
pnpm check:agents      # Agent 定义/工具/Provider 配置检查
pnpm check:dispatch    # 调度事件解析检查
pnpm check:session-acl # 会话只对创建者可见
pnpm smoke:workspace   # 真实 Gitea 克隆进会话目录
pnpm smoke:sandbox     # 会话沙箱隔离与写入
pnpm smoke:cdp         # CDP 导航/点击/截图
pnpm test:integration  # 以上集成检查
pnpm test              # typecheck + 静态检查 + plan 测试
```

Web 必须通过 `http://172.30.2.108:36013` 访问，才能匹配 Keycloak `reintest` client 已配置的 redirect URI。

`pnpm db:migrate` 必须先于 API / Agent / Runner 启动；Agent worker 启动时会预检 schema，缺列会直接退出并提示迁移。

共享 Postgres 时用 `PG_POOL_MAX`（应用连接池，默认 16）控制连接数；任务队列使用 Redis + BullMQ（`REDIS_URL` / `REDIS_PASSWORD`），不再占用数据库连接。避免多服务/多副本重启时触发 “too many clients”。

多用户并发：`AGENT_CONCURRENCY` 是每个 agent 副本的并发会话数（默认 5）；`docker-compose.agent.yml`
提供 4 副本 × 5 = 20 个会话真并行的部署片段。同一会话仍由 PostgreSQL advisory lock 串行化。
会话代码目录、沙箱、浏览器上下文都按 `sessionId` 隔离，会话读取边界是 `agent_sessions.user_id`。
机制与部署（Docker socket proxy、工作目录同路径挂载）见 `docs/agents/workspace-and-sandbox.md`
与 `sandbox/README.md`。

## 约定

- 代码只放在 `frontend/`、`backend/`、`packages/`；设计与竞品文档只放在 `docs/`。
- `.env`、Gitea token、LLM key、DB 密码只放服务端；不写进前端、日志或提交。
- 未经明确要求不执行 `git add/commit/push`。
