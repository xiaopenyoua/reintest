# Reintest

TestSprite 的 Web 端复刻，前后端完全分离：React SPA 只通过 REST/SSE 调后端；后端 API/Agent/Runner 独立进程、独立部署。

## 目录

```
frontend/            React 19 + Vite + Keycloak SPA（只依赖 HTTP API）
backend/
  api/               Fastify + TypeBox + Drizzle + SSE
  agent/             @earendil-works/pi-coding-agent 1.8 会话运行时
  runner/            Midscene Test + Playwright 执行器
  db/                Drizzle schema / migrations（仅后端）
packages/
  shared/            前后端共享的纯类型/常量（不含服务端实现）
docs/                竞品拆解与架构设计
```

## 前后端边界

- `frontend` 不 import `backend/*`，只使用 `packages/shared` 里的类型与常量。
- `backend` 不 import `frontend`；通过 `WEB_ORIGIN` 做 CORS allowlist。
- 前端构建产物是静态文件；API/Agent/Runner 独立容器，互不耦合。
- 认证：前端 `keycloak-js` 拿 Bearer token；后端 `jose` + JWKS 校验。

## 本地开发

```bash
cp .env.example .env    # 填入真实 key/token，不要提交
pnpm install
pnpm db:migrate
pnpm dev:api           # :3000
pnpm dev:web           # :36013
```

Web 必须通过 `http://172.30.2.108:36013` 访问，才能匹配 Keycloak `reintest` client 已配置的 redirect URI。

## 约定

- 代码只放在 `frontend/`、`backend/`、`packages/`；设计与竞品文档只放在 `docs/`。
- `.env`、Gitea token、LLM key、DB 密码只放服务端；不写进前端、日志或提交。
- 未经明确要求不执行 `git add/commit/push`。
