# Reintest

TestSprite 的 Web 端复刻，前后端完全分离：React SPA 只通过 REST/SSE 调后端；后端 API/Agent/Runner 独立进程、独立部署。

## 目录

```
frontend/            React 19 + Vite + Keycloak SPA（只依赖 HTTP API）
backend/
  api/               Fastify + TypeBox + Drizzle + SSE
  agent/             @earendil-works/pi-coding-agent 1.8 会话运行时
  runner/            Playwright + LLM Agent 执行器（Python 引擎）
  db/                Drizzle schema / migrations（仅后端）
packages/
  shared/            前后端共享的纯类型/常量（不含服务端实现）
docs/
  Clone-*             竞品拆解与架构设计
  测试平台功能对齐矩阵.md
  parity/             UI 实拍规格、竞品证据、实现盘点、backlog
```

## 前后端边界

- `frontend` 不 import `backend/*`，只使用 `packages/shared` 里的类型与常量。
- `backend` 不 import `frontend`；通过 `WEB_ORIGIN` 做 CORS allowlist。
- 前端构建产物是静态文件；API/Agent/Runner 独立容器，互不耦合。
- 认证：前端 `keycloak-js` 拿 Bearer token；后端 `jose` + JWKS 校验。

## 当前状态

- 已打通：Keycloak 真实登录、API JWT/JWKS、项目 CRUD、Gitea 仓库快照/关联、Pi SDK smoke、Agent worker（BullMQ `agent.run` + 事件落库）、会话 SSE 回放、Playwright+LLM runner（实时步骤/HTML 快照/视频/报告）。
- Agent 管理与实时调度：`/settings → Agent` 可编辑每个 Agent 的 Soul、工具、子 Agent 与**独立模型**（默认继承 Pi provider 的 `LLM_MODEL`），模型列表从 `LLM_BASE_URL` 动态发现；支持恢复默认、启停、版本冲突检测与审计。项目会话右侧面板新增「Agent 调度」固定 tab，从 `session_events` 实时投影主 Agent/子 Agent 的委派动画。架构与调研见 `docs/agents/architecture.md`，测试能力见 `docs/agents/testing.md`。
- 前端已按实拍复刻 4 个页面：All Projects、New Project、Project Setup、Session+Plan；品牌 **Reintest**，不复制计费促销块。开发时可访问 `http://172.30.2.108:36013/?preview=1` 查看无登录 UI。
- 未完成：pending action 确认/恢复、plan IR/proposal/diff/apply、execution 编排与 Run 页、Secret 卡片。详见 `docs/测试平台功能对齐矩阵.md`。

## 本地开发

```bash
cp .env.example .env    # 填入真实 key/token，不要提交
docker compose -f docker-compose.redis.yml up -d   # 本机 Redis（REDIS_PASSWORD）
pnpm install
pnpm db:migrate
pnpm dev:api           # :36023
pnpm dev:web           # :36013
pnpm dev:agent         # BullMQ agent.run/codegen.run worker
pnpm --filter @reintest/runner smoke
pnpm check:agents      # Agent 定义/工具/Provider 配置检查
pnpm check:dispatch    # 调度事件解析检查
pnpm --filter @reintest/queue smoke:outbox  # Redis + job_outbox 连通性
pnpm test              # typecheck + 上述两项检查
```

Web 必须通过 `http://172.30.2.108:36013` 访问，才能匹配 Keycloak `reintest` client 已配置的 redirect URI。

`pnpm db:migrate` 必须先于 API/Agent 启动（0017 agents / 0018 checks）；Agent worker 启动时会预检 schema，缺列会直接退出并提示迁移。

共享 Postgres 时用 `PG_POOL_MAX`（应用连接池，默认 16）控制连接数；任务队列使用 Redis + BullMQ（`REDIS_URL` / `REDIS_PASSWORD`），不再占用数据库连接。避免多服务/多副本重启时触发 “too many clients”。

## 约定

- 代码只放在 `frontend/`、`backend/`、`packages/`；设计与竞品文档只放在 `docs/`。
- `.env`、Gitea token、LLM key、DB 密码只放服务端；不写进前端、日志或提交。
- 未经明确要求不执行 `git add/commit/push`。
