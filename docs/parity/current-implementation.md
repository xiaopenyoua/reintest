# Reintest 当前实现盘点（对照架构设计 v2.2）

> 盘点时间：2026-12-07
> 盘点范围：`README.md`、`docs/Clone-架构设计-v2-落地版.md`、`frontend/`、`backend/`、`packages/`（排除 `node_modules`、`dist`）
> 方式：只读静态代码核对，不修改任何业务代码（本文档为盘点产物）。
> 状态定义：
> - **done**：代码存在、端到端接线，按设计可用（未做自动化测试的会注明）
> - **scaffold**：文件/表/依赖已建，但未接线、未完成或仅有占位
> - **missing**：架构要求但仓库内无实现
> - **decision**：架构中明确延期 / Alpha 不做

---

## 0. 一页结论

当前仓库是**“骨架 + 一条最小可用纵切”**，不是可运行的 TestSprite 产品：

- 已跑通的最小纵切：**Keycloak 登录 → 拉 `/v1/me` → 建项目 → 列 Gitea 仓库 → 关联仓库并生成代码快照 → 落库展示摘要**。
- **Agent 没有接业务**：Pi SDK 能在内存里创建会话并通过 `echo` 冒烟，但 `create_project` 只返回一个随机 UUID，不写 `pending_actions`，不落 `agent_sessions`，不产生 `session_events`。
- **聊天/SSE、待确认动作闭环、计划 IR、Midscene 执行、执行编排全部缺失**。Runner 仅两行 `console.log` 占位。
- **数据库 schema 很完整**（22 张表，覆盖大部分领域模型），但其中约一半表**没有任何读写代码**；并有 10 张架构要求的表尚未建。
- 无任何自动化测试、无 Docker/Compose、无 CI。

一句话：**控制面外壳和 Gitea 快照已完成；执行面与对话闭环基本为 0。**

> **增量更新（2026-12-07 15:20，在盘点之后）**
> - `backend/runner` 已由 workflow 的 runner-slice 补全并实测 2/2 通过，见 `docs/parity/runner-slice.md`。
> - 已新增 `backend/api/src/queue.ts`（pg-boss）、`routes/sessions.ts`（建会话、发消息、SSE 事件流）。
> - 已新增 `backend/agent/src/worker.ts`（pg-boss `agent.run` 消费者、会话锁、Pi 会话、事件落库）。
> - 前端已重做为 1:1 UI 壳（All Projects / New Project / Project 会话 + Setup/Plan 面板），参考 `docs/parity/ui-spec.md` 与 `docs/parity/screenshots/clone-*.png`；当前仍以 mock 数据渲染，待接 API。
> - 全局品牌已改为 **Reintest**；按用户要求，不复制右侧试用/计费促销卡与 credits 条。

> 附注：用户提出的 `API_PORT` 改用 `36023` 已在工作区生效（`API_PORT=36023`、`backend/api/src/env.ts` 默认值、`frontend/vite.config.ts` 的 `/api` 代理目标均已为 `36023`），本次盘点不再改动。

---

## 1. 仓库布局与运行方式

pnpm workspace（`pnpm-workspace.yaml`：`frontend`、`backend/*`、`packages/*`），Node `>=22`，`type: module`。

```
frontend/            React 19 + Vite SPA；Keycloak；单页 App
backend/
  api/               Fastify 5 + TypeBox + Drizzle + jose + Gitea 客户端
  agent/             @earendil-works/pi-coding-agent 1.8 SDK 会话（内存冒烟）
  runner/            @midscene/test + Playwright 依赖已装；src/main.ts 仅占位
  db/                Drizzle schema / 0000 迁移 / client
packages/
  shared/            前后端共享纯类型 / 常量
docs/
  Clone-*           竞品与架构设计
  parity/           本盘点报告
```

脚本：
- 根：`dev:web`、`dev:api`、`dev:agent`、`build`、`typecheck`、`db:generate`、`db:migrate`。
- `frontend`：`dev`(Vite 36013)、`build`、`preview`、`typecheck`。
- `backend/api`：`dev`(tsx watch)、`start`、`typecheck`。
- `backend/agent`：`dev`、`smoke`、`typecheck`。
- `backend/runner`：`dev`、`typecheck`。
- `backend/db`：`generate`、`migrate`、`typecheck`。

缺口：**没有 `typecheck`/`test` 的 CI，也没有 `Dockerfile` / `docker-compose.yml`**，与架构 §11 的 4 容器部署不符。

---

## 2. 模块状态总表

| # | 模块 | 状态 | 位置 | 说明 |
|---|---|---|---|---|
| 1 | Monorepo 布局 | **done** | `pnpm-workspace.yaml`、`package.json`、`tsconfig.base.json` | 前后端包已拆；README 已记录 |
| 2 | Keycloak 登录（前端） | **done** | `frontend/src/keycloak.ts`、`main.tsx` | `login-required`、20s refresh、Bearer 注入、401 → login |
| 3 | API 鉴权（后端 JWT/JWKS） | **done** | `backend/api/src/auth.ts` | jose JWKS + issuer + `azp` 校验；`users` upsert；默认 Personal workspace |
| 4 | DB schema / migrations | **done（部分表缺失）** | `backend/db/src/schema.ts`、`migrations/0000_warm_cerebro.sql` | 22 表 + 迁移；未验证是否已在远端库执行；缺 10 张架构表 |
| 5 | 项目 CRUD | **scaffold** | `backend/api/src/routes/projects.ts`、`frontend/src/App.tsx` | 有 list/create/get；无 update/delete；环境仅创建时顺带写一条 |
| 6 | Gitea 仓库快照 | **done（无自动化测试）** | `backend/api/src/gitea.ts`、`routes/gitea.ts`、`routes/projects.ts` | 列仓/树/关键文件/摘要，`repo_snapshots` 落库；前端展示原始 JSON |
| 7 | Pi SDK 会话 / 工具 / 策略 | **scaffold** | `backend/agent/src/{session,tools,policy,smoke}.ts` | 内存会话可跑；仅 `echo`、假 `create_project`；策略仅 allowlist + 正则脱敏 |
| 8 | Pending actions | **scaffold** | `backend/db/src/schema.ts`、`packages/shared/src/index.ts`、`backend/agent/src/tools.ts` | 有表/类型/占位工具；无持久化、无 confirm/reject/secret 路由 |
| 9 | Chat / SSE | **missing** | — | 无会话 API、无 `text/event-stream`、无事件落库/续传 |
| 10 | Plan IR / proposal / diff / apply | **missing** | 仅 `plans`/`plan_versions`/`test_cases`/`test_case_steps` 表 | 无共享类型、无生成、无 proposal、无 apply |
| 11 | Midscene runner | **scaffold** | `backend/runner/src/main.ts`、`backend/runner/package.json` | 依赖已装；`main.ts` 仅 2 行 console；无 `midscene.config.ts`、无 YAML、无 `runTestProject` |
| 12 | Artifacts | **scaffold** | `artifacts` 表、`ARTIFACT_DIR` 环境变量 | 无 ArtifactStore 代码、无写入/读取/签名 URL/TTL |
| 13 | 执行编排 | **missing** | 仅 `executions`/`execution_case_results`/`result_steps` 表 | 无 pg-boss、无 worker、无 API、无并发/关闭条件 |
| 14 | Workspace / membership | **scaffold** | `auth.ts`、`memberships` 表 | 首次登录建 Personal workspace + owner；无邀请/角色管理/多 workspace UI |
| 15 | Environments / Secrets | **scaffold** | `environments`/`secrets` 表、`SECRET_MASTER_KEY` | 项目创建时可写一条环境；无 CRUD、无 AES-GCM 加解密、无 runner 注入 |
| 16 | 前端壳 / 路由 / UI 体系 | **scaffold** | `frontend/src/App.tsx`、`styles.css` | 单页无 Router；无 Tailwind/shadcn/TanStack Query/Zustand/CodeMirror/React Flow |
| 17 | 测试 / CI / Docker | **missing** | — | 无 Vitest/Playwright Test、无 `.github`、无 Dockerfile/Compose |
| 18 | 计费 / 可观测 / 集成 | **decision** | — | 架构 §12/§13 明确 Alpha 不做（1:1 复刻时单列） |

---

## 3. 逐模块详情

### 3.1 Monorepo 布局 — done

- 实际目录是 `frontend/` + `backend/{api,agent,runner,db}` + `packages/shared`，与架构文档里 `apps/*` 的命名不同，但 README 已按实际目录修正，workspace 配置一致。
- `packages/shared` 仅导出纯类型与常量（`MeResponse`、`ProjectSummary`、`CreateProjectRequest`、`GiteaRepoSummary`、`PendingActionSummary`、`PENDING_RESULT_MARKER`、`API_PATHS`），符合“前端不 import 后端”的边界。
- 注意：`packages/shared` 只导出 `.ts` 源码（`exports: "." -> ./src/index.ts`），依赖打包工具直接吃 TS；这对 Vite/tsx 可用，但没有构建产物。

### 3.2 Keycloak 登录 — done

`frontend/src/keycloak.ts`：
- `keycloak-js` 单例 + `initPromise`，避免 StrictMode 重复 init。
- `onLoad: "login-required"`、`checkLoginIframe: false`、`pkceMethod: false`（与架构 §3.3 的兼容策略一致）。
- `startTokenRefresh()` 每 20s `updateToken(30)`，失败 `login()`。
- `authFetch()` 自动加 `Authorization: Bearer`，`Content-Type` 默认 JSON，401 触发 `login()`。
- `currentUser()` 读 `tokenParsed` 展示。

缺口/风险：
- 未配置 `silentCheckSsoRedirectUri`（架构示例有），因此没有静默检查 SSO 文件。
- `authFetch` 在发请求前不主动 `updateToken`，仅在 401 后重新登录，长请求可能拿到过期 token。
- 无 `RequireAuth` 组件 / 路由级守卫，登录态仅靠 `login-required` 全屏跳转。

### 3.3 API 鉴权 — done

`backend/api/src/auth.ts`：
- `createRemoteJWKSet` + `jwtVerify({ issuer })`，并额外校验 `payload.azp === KEYCLOAK_CLIENT_ID`（符合“无 audience mapper 时校验 azp”）。
- `ensureUser()`：`INSERT ... ON CONFLICT DO NOTHING` + 回读；若用户无 membership，事务内创建 `Personal` workspace 并写 `owner` membership。
- `loadAuthContext()` 返回 `user + workspaces[]`；`requireAuth` 作为全局 `preHandler`（`/health` 除外）。
- 提供 `requireWorkspaceRole()` 和 `assertMembership()`。
- 日志对 `authorization`、`*.token`、`*.apiKey` 做 redact。

缺口/风险：
- 无 `audience` 校验；依赖 `azp`。
- 未实现架构 §3.4 的 Keycloak `resource_access['reintest'].roles → app 角色` 映射（当前以本地 `memberships` 为准，属于可接受设计，但与文档描述有差异）。
- 无 403 统一错误页/错误码语义（当前仅返回 `{error}`）。
- 无 `audit_events` 写入。

### 3.4 DB schema / migrations — done（但有缺口）

- `backend/db/src/schema.ts` 有 **22 张表**，`migrations/0000_warm_cerebro.sql` 同为 **22 张**，Drizzle journal 有 `0000_warm_cerebro` 一条。表：
  `users`、`workspaces`、`memberships`、`projects`、`environments`、`secrets`、`repo_connections`、`repo_snapshots`、`agent_sessions`、`session_events`、`pending_actions`、`tool_attempts`、`idempotency_keys`、`plans`、`plan_versions`、`test_cases`、`test_case_steps`、`executions`、`execution_case_results`、`result_steps`、`artifacts`、`audit_events`。
- 有枚举：`membership_role`、`project_status`、`pending_kind`、`pending_status`、`plan_status`、`execution_status`、`case_status`、`artifact_kind`。
- `client.ts`：`pg.Pool({ max: 10 })` + `drizzle(pool, { schema })`。**未设置 `statement_timeout: 30000`**（架构 §5.1 要求）。
- 迁移是否已应用到远端 `reintest_db_local`：**仓库内无证据**，需实际执行 `pnpm db:migrate` 验证。

**架构 §5.2 要求但 schema 缺失的表（10 张）：**
`session_messages`、`brain_notes`、`plan_proposals`、`plan_proposal_changes`、`case_artifacts`、`execution_step_results`、`execution_attempts`、`analysis_reports`、`outbox_events`、`session_leases`。

另外 `secrets` 有 `ciphertext/iv/last4`，但仓库无加解密实现；`repo_connections` 有 `token_ciphertext` 但当前直接读环境变量 `GITEA_TOKEN`，未使用该表。

### 3.5 项目 CRUD — scaffold

`backend/api/src/routes/projects.ts`：
- `GET /v1/projects?workspaceId=`：按 workspace + membership 过滤，`updatedAt desc`。
- `POST /v1/projects`：校验 `owner/admin/member`；事务内插 `projects`，若带 `baseUrl` 再插一条 `environments`。
- `GET /v1/projects/:projectId`：通过 membership join 校验可见性。
- `POST /v1/projects/:projectId/repo`：关联仓库并快照。
- `GET /v1/projects/:projectId/repo`：读最近一次快照。

已接前端：`App.tsx` 有新建表单、项目列表、选中详情。

缺口：
- **无 `PATCH` / `DELETE`**（架构 §6.2/§6.3 与 TestSprite 都需要编辑/归档）。
- 无环境 CRUD、无 `instructions` 编辑、无 Run Behavior / execution settings。
- 新建时不校验 `baseUrl` 与环境唯一性；`assertMembership` 定义了但未使用。
- 无分页/搜索/排序。

### 3.6 Gitea 仓库快照 — done（未实测）

`backend/api/src/gitea.ts`：
- 用 `undici` + 可选 `Agent({ rejectUnauthorized:false })` 实现自签名证书。
- `giteaFetch()` 调 `/api/v1...`，token 用 `Authorization: token`，失败抛错并截断响应。
- `listRepos()`：`/user/repos?limit=50&sort=updated&order=desc`。
- `getRepo` / `getTree`（`recursive=1&per_page=1000`）/ `getFile`（base64 解码）。
- `buildRepoSnapshot()`：读固定 `KEY_FILES`（README/package.json/vite/next/入口等），从 `package.json` 抽取 `scripts`、`packageManager`、`techStack`、`hasTests`，扫描 `pages|routes|app` 路由候选与顶层目录，返回 `tree + files + summary`。
- `routes/projects.ts` 把快照写入 `repo_snapshots`，前端可展示 JSON。

缺口/风险：
- 无 `gitea_search_code`、无 `get_repo_summary` 工具化；当前只是 API 侧快照，Agent 无法调用。
- 无 `git clone` 路径；只走 API（架构允许 Alpha 走 API）。
- 无 SSRF 兜底之外的显式校验（`fullName` 用 `^[^/]+/[^/]+$` 正则，基本够用）。
- 无自动化测试，依赖真实 Gitea token 才能验证。
- `KEY_FILES` 是硬编码清单，非“路由表 → 页面组件”的递归探索。

### 3.7 Pi SDK 会话 / 工具 / 策略 — scaffold

`backend/agent/src/session.ts`：
- `ModelRuntime.create({ modelsPath, authPath })` → `getModel("reintest", LLM_MODEL)`。
- `SessionManager.inMemory() | open(file) | create(cwd, sessionDir)`。
- `DefaultResourceLoader`：`noExtensions/noSkills/noPromptTemplates/noThemes/noContextFiles`，只挂 `policyExtension`，自定义 system prompt。
- `createAgentSession({ noTools: "builtin", customTools: [echoTool, createProjectTool], thinkingLevel: "off" })`。
- `smoke.ts` 订阅 `message_update/tool_execution_*/agent_settled`，prompt 调用 `echo`，打印结果。

`tools.ts`：
- `echo`：真实回显。
- `create_project`：**只生成 `randomUUID()` 并 console.log**，返回 “Awaiting user confirmation”，**不写数据库**。

`policy.ts`：
- `tool_call` 仅允许 `echo/create_project`，其他 `block + terminate`。
- `tool_result` 用正则脱敏 `sk-*` / `ghp_*`。

缺口（对照架构 §7）：
- 无 `agent_sessions` 落库 / `pi_session_file` 回写 / `SessionManager.open` 恢复。
- 无 `message_update → session_events.appendToken`、`message_end → appendFinalMessage`、`tool_execution_* → upsertToolCard`、`agent_settled → finishRun` 的事件桥接。
- 无 pg-boss `agent-turn` 队列、无 `singletonKey=session:<id>`、无 advisory lock。
- 无架构 §7.4 的“同批 tool calls 原子性”预检（`getLeafEntry()` + gated/read-only 判定）。
- 无 `list_projects/get_project/gitea_*/get_repo_summary/get_run_status/ts_dump/request_secret/AskUserQuestion` 等业务工具。
- 无 20 条契约测试；`models-store.json` 和 `auth.json` 都是 `{}` 占位。
- `main.ts` 只做一次内存会话后 dispose，**不是 worker**。

### 3.8 Pending actions — scaffold

- 表 `pending_actions` 字段完整（`toolCallId/toolName/kind/args/result/status/version/attempt/expiresAt/effectRef` + 唯一键 `(session_id, tool_call_id)`）。
- `packages/shared` 有 `PendingActionSummary`、`PendingKind`、`PendingStatus`、`PENDING_RESULT_MARKER`。
- Agent 的 `create_project` 返回占位 pendingActionResult。

缺口：
- 无 `pendingActions.create()` 持久化；无 confirm/reject/secret/answer API。
- 无状态机 CAS（`proposed → confirmed → executing → succeeded/failed`）。
- 无 `idempotency_keys` / `tool_attempts` 写入。
- 无 `session.prompt()` 回注结果消息。
- 无 `request_secret` 加密入口。

### 3.9 Chat / SSE — missing

- 无 `POST /agent/sessions`、`GET /agent/sessions`、`POST /agent/sessions/:id/messages`、`interrupt`、`stream` 等任何路由。
- 无 `LISTEN/NOTIFY`、无 `text/event-stream`、无 `Last-Event-ID`/`since` 续传。
- `session_events` 表存在但零读写。
- 前端无聊天 UI、无 SSE hook。

### 3.10 Plan IR / proposal / diff / apply — missing

- 仅有 `plans/plan_versions/test_cases/test_case_steps` 四张表。
- 无共享 plan 类型、无 `strategy/category/case/step` IR、无 `proposal vs live plan`、无三层 diff、无 `apply-plan-edits`。
- 前端无 Plan 页面。

### 3.11 Midscene runner — scaffold

- `backend/runner/package.json` 已装 `@midscene/test@1.19.0`、`@midscene/web@1.19.0`、`playwright@1.65.2`。
- `src/main.ts` 仅：
  ```
  console.log("[runner] worker skeleton ready");
  console.log("[runner] Midscene Test will be wired to pg-boss execution jobs next");
  ```
- 缺：`midscene.config.ts`（`defineTestProject`/`PlaywrightAgent`/Chromium setup）、`cases/*.yaml`、plan→YAML 生成器、`runTestProject()`、`summary.json`/HTML report 解析、步骤截图映射、失败分类、`TS_STORAGE_STATE` 注入、AbortSignal 取消。

### 3.12 Artifacts — scaffold

- `artifacts` 表 + `artifact_kind` 枚举 + `ARTIFACT_DIR` 环境变量。
- 无 `ArtifactStore` 接口/实现；无本地写入、sha256、size/mime 计算、签名 URL、TTL/retention、按 workspace 隔离。

### 3.13 执行编排 — missing

- 仅 `executions` / `execution_case_results` / `result_steps` 表。
- **整个仓库无 `pg-boss` 依赖**（`pnpm-lock.yaml`/package.json 均无），与架构 §5.3/§9 的核心队列设计不符。
- 无 create execution API、无 dispatching → running → completed 关闭条件、无 `expected_count/completed_count` 更新、无并发控制、无 `execution_events`（表本身也没建）。

### 3.14 Workspace / membership — scaffold

- 首次登录自动建 `Personal` workspace + owner membership。
- API 层用 membership 做可见性/角色校验。
- 缺：多 workspace 创建、邀请、角色改名、Owner/Admin/Member/Viewer 管理 UI、`/w/:workspaceId/settings` 页面。

### 3.15 Environments / Secrets — scaffold

- `environments` 表（`baseUrl/authType/variables/isActive`）；项目创建时若传 `baseUrl` 会写一条 `Default`。
- `secrets` 表（`ciphertext/iv/last4`）+ `SECRET_MASTER_KEY`。
- 缺：环境 CRUD、`auth_type` 处理、变量注入、AES-256-GCM 加解密、`request_secret` 安全输入、runner 运行前解密注入、日志脱敏第二道防线（只有 agent 正则脱敏）。

### 3.16 前端壳 / 路由 / UI 体系 — scaffold

`App.tsx` 单页：
- 顶栏（用户 + 退出）、错误条、左侧项目列表/新建表单、右侧项目详情 + Gitea 仓库加载/关联 + 摘要 JSON。
- 无 Router（架构 §6.2 的 7 条路由全无）、无 workspace 切换、无聊天、无 Plan、无 Test Cases、无 Runs、无 Settings。
- 依赖只有 React/keycloak-js；**无 Tailwind/shadcn、TanStack Query、Zustand、TanStack Virtual、CodeMirror、React Flow**。
- `styles.css` 手写基础样式，不是设计系统。

### 3.17 测试 / CI / Docker — missing

- 无 `*.test.ts` / `*.spec.ts`；无 Vitest / React Testing Library / Playwright Test。
- 无 `.github/`、无 CI 配置。
- 无 `Dockerfile`、无 `docker-compose.yml`（架构 §11.3 的 web/api/agent/runner 四容器未落地）。
- `pnpm-workspace.yaml` 有 `allowBuilds`（esbuild/sharp/protobufjs），说明只处理了安装期构建脚本问题。

### 3.18 计费 / 可观测 / 集成 — decision

架构 §12/§13 明确 Alpha 不做：计费/credits、完整可观测、GitHub/Slack/Jira/Linear、Auto-Heal、live frames/Map/视频、企业 SSO。1:1 复刻 TestSprite 时需要重新评估（见 §5）。

---

## 4. 当前 API 面（实测 grep 结果）

只有 8 个路由处理器：

```
GET    /health
GET    /v1/me
GET    /v1/projects
POST   /v1/projects
GET    /v1/projects/:projectId
POST   /v1/projects/:projectId/repo
GET    /v1/projects/:projectId/repo
GET    /v1/gitea/repos
```

对照架构 / TestSprite，缺：session/messages/stream、pending-actions、plan、test-cases、executions、artifacts、environments、secrets、workspaces/invites、analysis、schedules、integrations。

---

## 5. 1:1 复刻 TestSprite 的具体缺口

> 判定依据：`docs/TestSprite-竞品拆解.md` 的功能地图（§2）、领域模型（§3）、API 面（§4.3）、事件模型（§4.4），以及 `docs/Clone-架构设计-v2-落地版.md` 的 Alpha 范围。
> 标注：**P0**=闭环必需；**P1**=产品可用性；**P2**=1:1 但对 Alpha 可后置。

### 5.1 P0 — 不补就没有产品闭环

1. **对话/会话 API + SSE**
   - `POST/GET /agent/sessions`、`POST /messages`、`GET /messages?limit`、`POST /interrupt`、`GET /stream`。
   - 事件溯源：`seq` 单调、`lastSeq`/`Last-Event-ID` 续传、重连先拉快照再按 seq 去重；`status + stopReason=requires_action`。
   - Token 级 `text_delta` / `tool_call_delta` 与 durable 事件分层，避免把半截参数写进 `session_events`。

2. **Pending actions 全生命周期**
   - 领域工具 `execute()` 只 `INSERT pending_actions`（不能直接产生副作用）。
   - `POST /agent/pending-actions/:id/confirm|reject`，`GET /:id`；`request_secret` 单独走安全通道。
   - CAS 状态机 + `idempotency_keys` + `tool_attempts`；确认后 `session.prompt("[[reintest:pending_result]] ...")` 回注结果。
   - 前端确认卡片（Create project / ts_commit / ts_run / AskUserQuestion / request_secret）。

3. **Agent 业务工具与策略闸门**
   - 只读：`list_projects`、`get_project`、`gitea_list_repos`、`gitea_tree`、`gitea_read_file`、`gitea_search_code`、`get_repo_summary`、`get_run_status`、`ts_dump`。
   - 写入（gated）：`create_project`、`ts_commit`、`ts_run`、`request_secret`、`AskUserQuestion`。
   - 同批 tool calls 原子性：一个 assistant message 里若有 gated 工具，非 gated 写工具必须被 `tool_call` 预检 block（架构 §7.4 的 `getLeafEntry()` 逻辑目前完全没写）。
   - 仓库/页面文本按 untrusted 处理，system prompt 已有一句，但工具结果未做来源标记。

4. **Pi ↔ DB 会话桥接 + 队列**
   - `agent_sessions` 落库、`pi_session_file` 首条消息后回写、`SessionManager.open` 恢复。
   - `session_events` 写入（token/消息/工具卡片/完成）。
   - pg-boss `agent-turn` 队列、`singletonKey=session:<id>`、`pg_try_advisory_lock`、`session_leases`。
   - 崩溃恢复：`running` 超时标 `interrupted`；pending 仍可确认；同键幂等重放。

5. **Plan IR + proposal/diff/apply**
   - 共享类型：`strategy.categories[]`、`caseKey/slug/title/description/priority/category/steps[]`、`hash`。
   - `POST /v3/project/:id/test-strategy` 生成 → `plan_proposals` 与 `plan_proposal_changes`。
   - live plan vs proposal 分离；三层 diff（计数/用例/步骤词级）；`apply-plan-edits` 只提交变更。
   - 补表：`plan_proposals`、`plan_proposal_changes`、`brain_notes`。

6. **Midscene YAML 生成 + Runner**
   - action step → `aiAct`、assertion → `aiAssert`、首步/环境 → `gotoUrl`；生成后 schema/Node 名校验。
   - `midscene.config.ts`（Chromium + PlaywrightAgent + fileSetup + `createMidsceneNodes`）。
   - `runTestProject({ projectRoot, configPath, resultDir })`；解析 `summary.json` / HTML report / 每步截图。
   - `execution_case_results` / `result_steps` / `artifacts` 映射；失败分类（product_bug / test_fragility / environment_issue）。
   - 认证：从 secret 生成 `storageState` 注入 context，不把密码写 YAML。

7. **执行编排**
   - `executions` 聚合根 + `expected_count/completed_count` + `epoch` + `idempotency_key`。
   - `execution.run` 每 case 一个 job，`UPDATE ... WHERE status='pending' RETURNING *` 抢占。
   - 并发 ≤20、超时、AbortSignal 取消、`completed_count == expected_count` 关闭 → `analysis_reports`。
   - execution SSE + `execution_events`（**该表当前未建**）。

8. **Artifacts**
   - `ArtifactStore` 接口 + 本地磁盘实现；sha256/size/mime 计算；按 execution/result/attempt 关联。
   - 签名/受权读取（不能走无鉴权静态目录）；TTL/retention；按 workspace 隔离。

9. **探索（Exploration）**
   - TestSprite 的核心是“Agent 真的去云浏览器探索”。当前完全没有：无 Playwright 探索会话、无 last screenshot、无 Pages Read、无 Notes。
   - 至少要有：`GET /exploration/snapshot`（轮询）+ 探索截图 + `brain_notes`。

10. **前端闭环**
    - Router 7 条路由；ChatTranscript（虚拟列表/粘底/tool 卡片/thinking 折叠）；PendingAction 卡片；PlanDiff；TestCaseDrawer；RunView；Settings。
    - UI 体系：Tailwind 4 + shadcn/Radix + TanStack Query + Zustand + TanStack Virtual + CodeMirror + React Flow。
    - SSE hook（fetch + ReadableStream、退避、seq 去重、resync）。

11. **质量基线**
    - Pi SDK 20 条契约测试；API `fastify.inject()` 测试；前端组件测试；平台自身 Playwright E2E；3 条 golden Midscene YAML + `model verify`。

### 5.2 P1 — 产品可用性 / 安全

- 项目 `PATCH`/`DELETE`、环境 CRUD、`instructions`/Run Behavior/execution settings。
- Secrets AES-256-GCM 实现 + `last4` 回显 + runner 解密注入 + 日志双保险。
- Workspace 多租户：创建/邀请/角色管理/设置页。
- `session_messages` UI 读模型、事件重建、`schema_version` 演进。
- `audit_events` 写入、`outbox_events`（若要做跨进程事件）。
- 失败分析 `analysis_reports`（统计摘要 → 后续 LLM 根因/qualityScore/fixPrompt）。
- 测试列表（Test List）、按项目扇出。

### 5.3 P2 — 1:1 但 Alpha 明确不做

- API 测试：`discover-apis`、`requests + pytest`、集成链识别（TestSprite 有 UI/API 双模态）。
- Auto-Heal：live DOM 重决策、不改保存的测试。
- Replay/Map：视频、live frame 流、页面路径图。
- AI judge 双层判定、pass criterion 对照、quality score、fix prompt。
- Schedule（hourly/daily/weekly/monthly + 时区 + 邮件）。
- GitHub App / PR 评论 / merge gate；Slack/Jira/Linear 通知与工单回写。
- credits/计费/套餐/feature flags；PostHog/Intercom。
- CLI / MCP 入口（共用 Agent 会话 + workspace API Key + tunnel）。
- 生产化：Docker Compose 四容器、Nginx 反代 SSE、HTTPS、RLS、`reintest_app` 角色、CA 挂载。

---

## 6. 建议的下一步（按依赖顺序）

1. **先补队列与会话桥接**：装 `pg-boss`，写 `agent_sessions/session_events` 读写 + `agent-turn` worker；把 `createReintestSession` 从冒烟脚本变成 worker。
2. **Pending actions 落库 + confirm/reject API**：让 `create_project` 真正创建 `pending_actions`，打通“对话 → 确认 → 项目落库”。
3. **Chat/SSE**：`session_events` + NOTIFY + `/stream` 续传；前端 SSE hook + 聊天页。
4. **Gitea 工具化**：把现有 `gitea.ts` 能力暴露成 Agent 只读工具 + `get_repo_summary`。
5. **Plan IR + proposal/diff/apply**：先做共享类型与 DB 表，再接生成与前端 PlanDiff。
6. **Runner 闭环**：`midscene.config.ts` + plan→YAML + `runTestProject` + 结果映射。
7. **执行编排 + Artifacts**：executions/execution_events/artifacts，最后接 RunView。
8. **质量**：从第 1 步起同步补契约测试，避免“接线即回归”。

---

## 7. 证据索引

- 架构：`docs/Clone-架构设计-v2-落地版.md`（§3 认证、§4 Gitea、§5 Postgres、§6 前端、§7 Pi SDK、§8 Midscene、§9 编排）。
- 竞品：`docs/TestSprite-竞品拆解.md`（§2 功能地图、§3 领域模型、§4.3 API、§4.4 事件）、`docs/TestSprite-一页摘要.md`。
- 代码：`backend/api/src/{main,auth,db,gitea,env}.ts`、`backend/api/src/routes/{projects,gitea}.ts`、`backend/db/src/{schema,client}.ts`、`backend/db/migrations/0000_warm_cerebro.sql`、`backend/agent/src/{session,tools,policy,smoke,main}.ts`、`backend/runner/src/main.ts`、`frontend/src/{App,keycloak,main}.tsx`、`packages/shared/src/index.ts`。
