# TestSprite 复刻：技术选型与架构设计（v1.0）

> **注意**：本版是“全量/规模化参考”。当前项目已确定 React SPA + Keycloak + 给定 Postgres + 仅 Web + 不计费/可观测，请以 **`Clone-架构设计-v2-落地版.md`** 为准；本文件保留用于 P2/P3 的 CLI/MCP/API 测试/规模化参考。

> **版本**：v1.1（2026-12-07）。经 pi-agent 源码审查 + 交付可行性审查后修订：冻结 DurableTransport 为唯一闸门实现、修正用户消息/占位 toolResult 投影、执行结果拆 case/step 两级、MVP 下调为 10–12 周 Alpha、计费/媒体/RLS/队列按 Alpha 收敛。
>
> **目标**：用 `@mariozechner/pi-agent` 0.9 作为 Agent 内核，重新实现一个功能对标 TestSprite 的 AI E2E 测试平台。
> **定位**：功能对标、干净室实现——复刻产品行为/工作流/数据模型，不复制对方代码、Prompt、品牌资产或私有算法。
> **pi-agent 假设**：指 npm 包 `@mariozechner/pi-agent@0.9.0` + `@mariozechner/pi-ai@0.9.0`（已核对源码/类型）。若你指的是另一个 pi-agent，请纠正。
> **部署假设**：MVP 部署在 AWS us-east-1；如面向中国大陆，可整体替换为阿里云/腾讯云（对象存储、队列、认证、邮件需替换）。
> **团队/节奏假设**：6–8 人；**10–12 周设计伙伴 Alpha**（单 UI 项目、单环境、10–30 条计划、基础执行/截图回放），**5–6 个月 GA**（UI 主链路 + 计划审阅 + 执行取证 + 一个 CI 渠道），12–18 个月才谈“四面齐全”的竞品对标（需要 10–12 人）。

---

## 0. 一页结论

### 0.1 推荐组合

| 层 | MVP 推荐 | 规模化/自托管 |
|---|---|---|
| 前端 | Next.js 15 App Router + React 19 + TypeScript + Tailwind + shadcn/ui + TanStack Query + Zustand + CodeMirror 6 + React Flow | 同左；Monaco 按需懒加载 |
| API | Node 22 + Fastify + TypeBox + `@fastify/swagger` + Zod；REST/OpenAPI + SSE | 同左，拆服务 |
| Agent | `pi-agent` + 自研 `DurableTransport`；`pi-ai` 做 provider 流 | 同左；模型网关独立 |
| 数据 | PostgreSQL 16 + Drizzle + RLS；Redis 7；S3 兼容对象存储 | Postgres 分区/读副本；R2/S3 + CDN |
| 队列 | BullMQ + Redis（任务/并发信号量）；Postgres 为状态真源 | Temporal（长流程/补偿） |
| 执行 | ECS Fargate + 常驻 browser-worker 池 + 托管 Browserbase/Steel | EKS + gVisor + 自托管 Steel + K8s Job |
| 认证 | Better Auth（Organization + API Key + Google OIDC） | + WorkOS SAML/SCIM |
| 计费 | Stripe + 双分录 credits ledger | 同左；中国区换支付宝/微信 |
| 可观测 | OTel + Grafana Cloud + Sentry + PostHog | + Langfuse/Datadog |

### 0.2 一句话架构

> **Portal / CLI / MCP 共享 Domain API 与执行数据面；Agent Runtime 用 pi-agent 承载“可持久化、可暂停、可恢复”的会话；LLM 只产出提案性 artifact（计划、代码、判定、分析）；确定性服务负责校验、提交、执行、计量；TestSprite 侧写操作与 credits 花费走 pending action 闸门。**

### 0.3 三个不可妥协的决策

1. **不要用 `ProviderTransport` 直接跑业务工具**。它内部走 `pi-ai agentLoop`，会自动执行全部 tool calls 并继续；没有“副作用前暂停”。必须实现 `DurableTransport`（自定义 `AgentTransport`），在 gated tool 后停止循环，持久化 pending action，确认后再 resume。
2. **Plan 是 source of truth，代码是派生物**。存 `plan version + compiled artifact hash + run trace`；每个 result 绑定 artifact hash。不要让“上次运行代码/上次录制步骤”成为隐式真相。
3. **Secret 永不进 Agent 上下文**。Agent 只创建 secret card / 调声明式请求工具；真实凭据由 credential proxy 在服务端注入；Agent 沙箱默认 deny egress。

---

## 1. 复刻边界

### 1.1 功能范围（对标）

- 对话式创建项目（AskUserQuestion、Draft、确认卡片）、多 session、项目记忆
- 云浏览器探索（live view、截图、HTML snapshot、pages read）
- 测试计划（strategy/use case/NL steps/pass criterion）、proposal/diff/apply、Form/YAML 批量编辑
- UI 测试代码生成（Python + Playwright）、云端执行、逐步回放、Map/List、视频
- 失败归因（Error/Cause/Fix）、AI judge、Auto-Heal
- API 测试（discover-apis、endpoint/integration、Auto-Auth、Blocked）
- 运行编排、AI 分析、报告/PDF、Insights
- Test List/Schedule、GitHub PR/Push、Slack/Jira/Linear、通知
- Workspace/角色/API Key/计费、CLI/MCP
- 多环境、Test Files、Run Behavior、Extra Instructions

### 1.2 非目标（第一版不做）

- 不复制竞品 Prompt、内部评分公式、专有 UI 素材、商标、工具名/文案；使用自有命名，独立重写规格与文案，保留设计来源记录，P0 做法务 review。
- 不做移动原生 App/桌面应用/性能压测。
- 不做任意语言代码生成（先 Python + Playwright/requests）。
- 不做自带 CI runner（只做 GitHub App/CLI/Webhook 集成）。
- 不做完全自治的“无人确认”生产写操作。

### 1.3 成功标准

- **Agent 闭环**：一句话 → 3 个问题 → Draft → 创建项目 → 探索 → 计划提案 → Apply → 运行 → 报告。
- **可恢复**：关闭页面 30 分钟后回来，会话/卡片/运行状态不丢；双击 confirm 不重复建项目/重复跑。
- **可审计**：每个 result 能追到 plan step、artifact hash、截图/HTML snapshot、模型/成本。
- **可信判定**：硬断言失败不可被 judge 翻成 PASS；无 step log 的 PASS 标 `passed_unverified`。
- **可扩展（Alpha）**：5 个设计伙伴、5 个项目、20 并发、1k tests/day、p95 调度 < 60s。100 项目/100 并发/10k tests/day 是 P2 目标，用真实数据校准，不作为 Alpha 验收。

---

## 2. 总体架构

```mermaid
flowchart TB
  subgraph Client
    WEB[Next.js Web]
    CLI[CLI]
    MCP[MCP Server]
  end

  subgraph Control
    API[Fastify API / SSE / Webhooks]
    AGENT[Agent Runtime<br/>pi-agent + DurableTransport]
    SCHED[Scheduler / Outbox Relay]
  end

  subgraph Data
    PG[(Postgres<br/>truth)]
    REDIS[(Redis<br/>leases / streams / queues)]
    S3[(S3-compatible<br/>artifacts)]
  end

  subgraph Execution
    DISPATCH[Execution Orchestrator]
    RUNNER[Sandbox Runner]
    BROWSER[BrowserProvider<br/>managed or self-hosted]
    FRAMES[Frame/Video Service]
    JUDGE[Judge / Analyzer]
  end

  subgraph External
    LLM[Model Gateway]
    GH[GitHub App]
    SLACK[Slack]
    JIRA[Jira/Linear]
    STRIPE[Stripe]
  end

  WEB --> API
  CLI --> API
  MCP --> API
  API --> PG
  API --> REDIS
  API --> S3
  API --> AGENT
  AGENT --> LLM
  AGENT --> PG
  AGENT --> REDIS
  AGENT --> BROWSER
  API --> DISPATCH
  DISPATCH --> REDIS
  DISPATCH --> RUNNER
  RUNNER --> BROWSER
  RUNNER --> FRAMES
  RUNNER --> S3
  RUNNER --> PG
  RUNNER --> JUDGE
  JUDGE --> LLM
  JUDGE --> PG
  SCHED --> API
  SCHED --> GH
  SCHED --> SLACK
  SCHED --> JIRA
  API --> STRIPE
```

### 2.1 服务/进程边界

| 进程 | 职责 | 备注 |
|---|---|---|
| `web` | Next.js UI；只做认证/聚合，不直连 DB | Node runtime |
| `api` | REST/OpenAPI、SSE、webhooks、RBAC、domain CRUD、pending action confirm | Fastify |
| `agent-runtime` | 每 session 单写者 actor；pi-agent；tools；上下文；模型网关 | 独立进程，按 session lease |
| `execution-orchestrator` | 预物化 result/DAG、seal、派发、关闭、outbox | 可与 api 同进程起步 |
| `sandbox-runner` | 常驻 browser-worker 池（Alpha）或每测试 K8s Job（规模）；Playwright/requests；产物 | 独立镜像 |
| `analyzer` | 运行关闭后的分析、失败分组、报告 | 租约 + fence |
| `scheduler` | cron、GitHub/Stripe webhook、outbox fan-out | 独立 worker |
| `mcp` | stdio MCP server（8 tools） | 用户侧 npx |
| `cli` | 终端客户端 | 用户侧 npm |

**Alpha 部署物只保留 3 类**：`web`（Next.js）、`app`（Fastify API + agent-runtime + orchestrator + analyzer + scheduler，以 `WORKER_ROLE` 启动不同 worker）、`runner`（Python 镜像）。mcp/cli 只发 npm 包。等发布节奏/容量真正分化再拆服务。

**原则**：API 不跑 LLM、不跑浏览器；Agent 不直接写 DB；Runner 不持有 LLM key；跨服务写操作带 `org_id` + `idempotency_key`。

---

## 3. 技术选型与理由

### 3.1 云/部署：MVP ECS Fargate，规模化 EKS

- **MVP 推荐**：ECS Fargate 跑 web/api/agent/scheduler/analyzer；execution runner 作为独立 Fargate task 连接**托管浏览器**（Browserbase/Steel Cloud）。理由：不碰 K8s；托管浏览器解决隔离/live view/录屏；Fargate 按需扩缩。
  - **冷启动警告**：Fargate task 启动约 30–60s，而单条 UI 测试只有 5–30s；如果每条测试一个 task，冷启动会主导成本/时延。MVP 用**一小池长驻 runner task**，每个 task 同一时间只跑一条测试、每次重置临时工作区/浏览器 context；不同租户绝不复用同一容器。若吞吐/隔离要求更高，P1 就把执行面迁到 EKS 预热 node pool（K8s Job 冷启动 ~5–10s）。
- **规模化/自托管**：EKS + gVisor node pool + 自托管 Steel + 每测试 K8s Job。理由：自托管浏览器、gVisor/Firecracker 隔离、细粒度调度、成本下降。
- **不推荐 MVP 自研 Firecracker/浏览器池**：工程量过大；先用托管验证产品与需求。
- **中国区**：阿里云 ACK/ECS + RDS PG + OSS + 支付宝/微信；镜像与 S3 兼容层不变。

### 3.2 前端：Next.js 15 + React 19

- **推荐**：App Router + RSC shell；客户端组件承载 chat/plan/run。
- **状态**：TanStack Query 管服务端状态（项目/计划/运行），Zustand 管 UI/SSE 缓冲；不用 Redux。
- **实时**：SSE（fetch + ReadableStream），不用 EventSource；`Last-Event-ID`/`since` + seq 去重；15s heartbeat。
- **组件**：Tailwind + shadcn/ui + Radix；CodeMirror 6（YAML/代码/step 高亮，轻量）；Monaco 按需懒加载；React Flow 画 Map/DAG；`react-virtuoso` 虚拟列表。
- **不推荐**：把 SSE 事件塞进全局 store；每个 session 用独立 reducer。

### 3.3 后端：Fastify + TypeBox + REST/OpenAPI

- **推荐**：Fastify + TypeBox + `@fastify/swagger`。理由：TypeBox 与 pi-ai 的 Tool 参数同源；JSON Schema 原生校验；直接产 OpenAPI 给 CLI/MCP/SDK；SSE 简单。
- **不推荐 NestJS**：DI/装饰器样板重，与 TypeBox/长驻 worker 风格不一致；团队 >15 人且强依赖 NestJS 生态再评估。
- **协议**：公共 API 用 REST/OpenAPI 3.1；内部用生成的 typed client；不把 tRPC 作公共契约。
- **校验**：TypeBox/Zod 二选一，统一在 `packages/contracts`；pi-agent Tool 参数直接用 TypeBox。

### 3.4 数据库：Postgres 16/17 + Drizzle + RLS

- **推荐**：Postgres + Drizzle ORM。理由：SQL-first、复杂聚合/JSONB/RLS/pgvector/分区都可控；运行时轻。
- **备选**：Prisma（DX 好，但 RLS/复杂 SQL 弱）。
- **多租户**：所有业务表带 `workspace_id`（本文早期段落中的 org 视为同义）；应用层强制过滤 + RLS 双保险。**硬化要求**：专用非 owner 应用角色 + `FORCE ROW LEVEL SECURITY`；repository 层 fail-closed（`current_setting('app.workspace_id', true)` 缺失即 `RAISE`）；worker/outbox/analyzer/scheduler job payload 带 workspaceId 并走同一 wrapper；CI 枚举所有租户表，断言跨租户查询返回 0；transaction pooler 下用 `SET LOCAL`。事件表按月分区/保留（30/90 天）。
- **搜索**：Brain/文档先用 `tsvector` + GIN；语义召回再加 pgvector。
- **迁移**：drizzle-kit；生产禁止 `db push`。

### 3.5 队列/工作流：BullMQ 起步，Temporal 预留

- **推荐 MVP**：BullMQ + Redis。理由：每 result 一个 job、并发信号量、rate limit、延迟/重试、jobId 去重；Redis 本来就要用于 session lease/SSE fan-out。
  - **ADR-003 冻结**：MVP 用 BullMQ；不再并行评估 pg-boss，除非决定"去掉 Redis"（那时改用 pg-boss + Postgres LISTEN/NOTIFY）。长任务 `extendLock`/heartbeat；并发 permit 用带 TTL 的 lease，防进程崩溃泄漏；job 幂等靠 DB `result/attempt` 条件 UPDATE，不靠 exactly-once；补 kill -9/重复投递/cancel 混沌测试。
- **备选**：pg-boss（复用 Postgres、事务入队；吞吐/长流程弱）。
- **规模化**：Temporal 承载 execution/analyze 的长流程、补偿、sealed epoch；但 `JobRunner` 接口从第一天抽象。
- **真相源**：任务状态仍以 Postgres 为准；Redis 只做分发/信号量。

### 3.6 沙箱/浏览器

- **MVP**：托管 Browserbase/Steel Cloud；`BrowserProvider` 接口（createSession/connect/getFrames/stop），Runner 通过 CDP 驱动；数据出 VPC 需评估。
- **规模化/自托管**：EKS + gVisor + 自托管 Steel；每测试独立 Pod；私有 IPC、只读 rootfs、非 root、CPU/mem/PID 限额、deny egress + allowlist。
- **不推荐**：`--ipc=host`/`--single-process`（竞品产物里有，但削弱隔离）；若必须，host 指专用容器 namespace。
- **live frames**：CDP `Page.startScreencast` → JPEG → Redis Stream/S3；SSE 只发 frame URL + seq；1 fps 足够。
- **视频**：Playwright `recordVideo` → ffmpeg → S3；失败保留 trace.zip。
- **handover**：WebSocket 代理 CDP `Input.*` + screencast；MVP 用托管 live view。
  - `BrowserProvider` 必须包含 `createSession`、`connect`、`getFrames`、`liveViewUrl`、`sendInput`、`stop`；只有下行帧无法支持真人接管。
  - `ts_hand_over` 是独立暂停态：结束当前 turn、释放控制权、等待人工 `release` 再 resume；接管时 abort 在途 agent 动作。

### 3.7 认证/计费/可观测

- **认证**：Better Auth（Postgres adapter、Google OIDC、organization、组织级 API Key）。企业 SAML/SCIM 后续叠 WorkOS。
- **计费**：**Alpha 只做** Stripe 订阅（seat）+ `usage_events` append-only + `org_balance` 原子扣减；run 创建时按保守估算 check-and-decrement，关闭时按实际 reconcile，允许小额负余额并在 0 时软阻断；不做 holds/复式/退款。**P3** 再上双分录 `credit_ledger`（预留→结算→退款）。LLM 用量来自 pi-ai `Usage`，沙箱按分钟/CPU，存储按 GB·天。
- **可观测**：OTel（trace：agent.turn/llm.call/execution/result/sandbox）、Grafana Cloud、Sentry、PostHog；规模化接 Langfuse 看 LLM。
- **邮件/OTP**：SES inbound/Mailgun；每 org 托管 inbox；正则 + LLM fallback 解析验证码。

### 3.8 Build vs Buy

| 能力 | 建议 | 理由 |
|---|---|---|
| Agent runtime / DurableTransport | **自建** | 核心差异化；pi-agent 只提供循环原语 |
| Plan IR / diff / apply | **自建** | 产品护城河；与竞品数据模型对齐 |
| Codegen + 校验 | **自建** | 质量/成本核心；需要自有 eval |
| Execution orchestrator | **自建** | sealed epoch/预物化/幂等是可靠性核心 |
| Browser 沙箱 | **买**（MVP）→ 自建（规模） | 自研浏览器池/隔离/录制工程量极大 |
| Auth | **买/用开源**（Better Auth） | 组织/API Key/SSO 复杂，非差异化 |
| Billing | **买**（Stripe） | 税务/发票/订阅复杂；ledger 自建 |
| Email/OTP | **买**（SES/Mailgun） | 基础设施 |
| Observability | **买**（Grafana/Sentry/PostHog） | 非差异化 |
| LLM 网关 | **自建薄层** + 可选 LiteLLM/Portkey | 需要预算/fallback/审计，但不要重造 provider SDK |

---

## 4. 仓库结构

```
apps/
  web/                 # Next.js
  api/                 # Fastify
  agent-runtime/       # pi-agent worker
  execution-orchestrator/
  sandbox-runner/      # Python/Playwright/requests image
  analyzer/
  scheduler/
  mcp/
  cli/
packages/
  db/                  # Drizzle schema/migrations
  domain/              # pure TS domain services
  contracts/           # TypeBox/Zod + OpenAPI
  agent/               # DurableTransport, tools, context, gateway
  test-ir/             # Plan IR, YAML codec, canonical hash, diff
  codegen/             # templates, prompts, validators
  browser/             # BrowserProvider abstraction
  artifacts/           # S3, signed URLs, retention
  ui/                  # shadcn components
  config/
infra/
  terraform/
  helm/
```

**边界规则**：`domain` 不依赖 Fastify/DB client；`db` 只暴露 repository；`agent` 只通过 `DomainClient` 调 API；`sandbox-runner` 只读 artifact/environment，不读 agent 代码。

---

## 5. 领域模型（Postgres）

> **命名冻结（P0 前必须做一次 canonical schema review）**：对外用 **Workspace / Project / Session / Run / Result**；DB 统一 `workspace_id / project_id / session_id / execution_id / result_id`。本文早期段落中的 `org/org_id` 与 `workspace` 同义，落地以 `workspace_id` 为准；不要在代码里混用 org/workspace、run/execution、test_result/result。

### 5.1 控制面

| 表 | 关键字段 |
|---|---|
| `orgs` | id, name, plan, status |
| `users` | id, email, name |
| `memberships` | org_id, user_id, role |
| `api_keys` | id, org_id, user_id, prefix, hash, scopes, expires_at |
| `projects` | id, org_id, name, type, status(draft/created), created_by, instructions |
| `environments` | id, project_id, name, base_url, auth_type, variables JSONB, is_active |
| `secrets` | id, org_id, environment_id, kind, ciphertext, kms_key_id, last_verified_at |
| `project_resources` | id, project_id, kind, s3_key/url, status, metadata |
| `agent_sessions` | id, org_id, project_id, user_id, title, model_key, status, stop_reason, last_seq, lease_owner, lease_expires_at, usage JSONB |
| `session_events` | session_id, seq, type, payload JSONB, actor, schema_version, idempotency_key, created_at |
| `session_messages` | session_id, message_id, role, message JSONB, tool_call_ids, seq |
| `session_commands` | id, session_id, command_id, idempotency_key, kind, payload, status, accepted_seq |
| `pending_actions` | id, session_id, assistant_message_id, tool_call_id, tool_name, kind, args, display, overrides, status, version, attempt, lease_owner, expires_at, effect_ref |
| `turn_barriers` | session_id, assistant_message_id, expected_tool_calls, resolved, status |
| `session_summaries` | session_id, from_seq, to_seq, summary_md, model_key, usage |
| `brain_notes` | id, project_id, section_key, title, keywords[], content_md, version, sha256 |
| `brain_note_revisions` | note_id, version, content_md, editor |
| `model_usage` | id, org_id, session_id, turn_id, attempt, model_key, tokens, cost_usd, provider_request_id |
| `session_leases` | session_id, owner, expires_at, heartbeat_at |
| `idempotency_keys` | scope, key, response, status, expires_at |

### 5.2 计划/测试

| 表 | 关键字段 |
|---|---|
| `plans` | id, project_id unique, active_version, active_hash |
| `plan_versions` | id, plan_id, version, hash, strategy JSONB, variables JSONB, resource_snapshot_ids[], generator_meta, status |
| `test_cases` | id, plan_version_id, case_key, slug, title, description, priority, category_slug, is_integration, hash |
| `test_case_steps` | id, test_case_id, step_index, step_id, type, description, input_spec JSONB |
| `plan_proposals` | id, plan_id, base_version, base_hash, session_id, status, idempotency_key, applied_version |
| `plan_proposal_changes` | id, proposal_id, seq, op, case_key, before_hash, after_case JSONB |
| `case_artifacts` | id, case_key, plan_version_id, env_fingerprint, scaffold_version, generator_model, code_s3_key, code_hash, status, validation JSONB |
| `api_endpoints` | id, project_id, method, path_template, schemas, auth_kind, source, confidence |
| `api_integration_chains` | id, project_id, name, steps JSONB, bindings JSONB, signature |
| `api_probes` | id, project_id, method, path_template, status_code, duration_ms, response_summary (redacted) |
| `auth_profiles` | id, project_id, environment_id, type, config_encrypted, state, last_verified_at, failure_reason |

### 5.3 执行/分析

| 表 | 关键字段 |
|---|---|
| `executions` | id, project_id, environment_id, kind, status, epoch, sealed_at, expected_result_count, completed_count, stats JSONB, request JSONB, idempotency_key |
| `execution_case_results` | id, execution_id, epoch, case_key, plan_version_id, artifact_id, status, attempt_count, verdict JSONB, failure_class, failure_signature, blocking_upstream_result_id |
| `execution_step_results` | id, case_result_id, step_index, status, upstream_step_result_id, error | 仅 integration chain 用；case 级统计口径不变 |
| `execution_dependencies` | execution_id, upstream_result_id, downstream_result_id |
| `execution_attempts` | id, result_id, attempt_no, kind(original/healed), status, exit_code, timed_out, error_class, transcript_s3_key, heal_meta |
| `result_steps` | id, attempt_id, step_index, planned_type, actual_action, status, duration_ms, screenshot_artifact_id, html_artifact_id, heal_decision JSONB |
| `result_assertions` | id, attempt_id, step_index, kind(hard/judge), expected, actual, passed, evidence_artifact_id |
| `execution_events` | execution_id, seq, kind, result_id, payload JSONB |
| `artifacts` | id, kind, s3_key, sha256, size, mime, execution_id, result_id, attempt_id, expires_at |
| `analysis_tasks` | id, execution_id, epoch, status, attempts, claimed_by, lease_expires_at, fence |
| `analysis_reports` | id, execution_id, epoch, attempt_no, summary JSONB, fix_prompt, quality_score, narrative |
| `failure_signatures` | id, project_id, signature, error_class, first_seen, last_seen, count |
| `insight_issues` | id, project_id, environment_id, case_key, signature, status, is_regression, is_flaky |
| `case_verdict_latest` | project_id, environment_id, case_key, last_result_id, last_verdict, last_run_at, consecutive_fail_count, recent_verdicts |
| `test_lists` / `test_list_items` | id, org_id, name；list 跨项目引用 + per-project env pin |
| `schedules` | id, org_id, target_type, target_id, cron, timezone, recipients, status |
| `github_triggers` | id, project_id, type, repo, branch, event_match, url_template, environment_id |
| `tickets` | id, org_id, result_id, tracker, external_key, signature_hash, status |
| `external_refs` | id, workspace_id, consumer, dedup_key, external_id, url |
| `credit_ledger` / `credit_hold` | 双分录 + 预留/结算/退款 |
| `audit_events` | id, workspace_id, actor, action, resource, before/after, request_id |
| `outbox_events` | id, aggregate_type, aggregate_id, event_type, payload, dedup_key, published_at |

### 5.4 关键约束

- `session_events(session_id, seq)` 唯一；seq 由 `agent_sessions.last_seq` 原子递增。
- `pending_actions(session_id, tool_call_id)` 唯一；`status` 状态机。
- `plan_versions(plan_id, version)` 唯一；`test_cases(plan_version_id, case_key/slug)` 唯一。
- `plan_proposals.idempotency_key` 唯一；apply 用 baseVersion+baseHash+CAS。
- `executions.idempotency_key` 唯一；`execution_case_results(execution_id, epoch, case_key)` 唯一；`execution_step_results(case_result_id, step_index)` 唯一。`completed_count`/`expected_count` 只数 **case 级**；integration step 只影响 case 内状态与 Blocked 传播。
- `analysis_tasks(execution_id, epoch)` 唯一；fence 单调。
- `outbox_events(topic, dedup_key)` 唯一。

---

## 6. Agent Runtime：pi-agent 深度集成

### 6.1 pi-agent 0.9 能力/限制（已核对源码）

**能力**
- `Agent`：state、subscribe、prompt、queueMessage、replaceMessages、abort、waitForIdle、queueMode。
- `AgentTransport`：唯一扩展点；可替换 ProviderTransport/AppTransport。
- `AgentTool`：TypeBox schema + `label` + `execute(toolCallId, params, signal)`。
- `AgentEvent`：agent_start/end、turn_start/end、message_start/update/end、tool_execution_start/end。
- `pi-ai`：多 provider、stream/streamSimple/complete、Usage/cost、Model contextWindow/maxTokens。

**限制（必须解决）**
- 无持久化：messages 只在内存。
- 无副作用闸门：`ProviderTransport` 用 `pi-ai agentLoop`，自动执行全部 tool calls 并继续。
- 无多 agent/沙箱/重试/租约。
- `prompt()` 总会追加 user message；resume 需要占位/自定义 transport。
- `queueMessage` 只能注入下一轮，不能中断当前 turn。
- 0.x API 不稳定：锁定版本，封装在 `packages/agent`。

### 6.2 `DurableTransport`：唯一执行路径

不要直接用 `ProviderTransport` 跑业务工具。实现 `DurableTransport`，自研单轮循环（只调 `pi-ai stream/streamSimple`，不用 `agentLoop`），把 `Agent` 仅当作内存投影/事件出口：

```ts
export class DurableTransport implements AgentTransport {
  async *run(messages, userMessage, cfg, signal): AsyncIterable<AgentEvent> {
    const intent = this.intent; // 'user' | 'resume' | 'control'
    let msgs = intent.kind === 'resume' ? [...messages] : [...messages, userMessage];
    let assistant: AssistantMessage;

    while (true) {
      const ctx = { systemPrompt: cfg.systemPrompt, messages: msgs, tools: cfg.tools };
      const stream = streamSimple(cfg.model, ctx, { signal, reasoning: cfg.reasoning });

      for await (const ev of stream) yield mapToAgentEvent(ev); // message_start/update/end
      assistant = await stream.result();
      msgs.push(assistant);

      const toolCalls = assistant.content.filter(c => c.type === 'toolCall');
      if (toolCalls.length === 0) {
        yield { type: 'agent_end', messages: msgs };
        return;
      }

      // 一条 assistant message 的所有 toolCall 都要处理；不能遇到第一个 gated 就丢弃其余
      let hasGate = false;
      for (const call of toolCalls) {
        yield { type: 'tool_execution_start', toolCallId: call.id, toolName: call.name, args: call.arguments };
        const tool = this.registry.get(call.name);
        const args = validateWithTypeBox(tool.parameters, call.arguments);
        // gated tool 的 execute 只创建 pending action，不执行业务 handler
        const result = await tool.execute(call.id, args, this.toolContext(signal));
        yield { type: 'tool_execution_end', toolCallId: call.id, toolName: call.name, result, isError: false };

        const tr = toToolResultMessage(call, result);
        yield { type: 'message_start', message: tr };
        yield { type: 'message_end', message: tr };
        msgs.push(tr);

        if (result.details?.gate) hasGate = true;
      }
      if (hasGate) {
        // 所有 toolCall 都已有终态 toolResult；turn_barrier 记录待确认项；停止本回合
        yield { type: 'agent_end', messages: msgs };
        return;
      }
      // 没有 gate → 继续下一轮
    }
  }
}
```

**实现约束（来自 pi-ai 0.9 源码）**
- `AgentToolResult` 只有 `{content, details}`；**没有 `isError` 字段**。工具失败必须 `throw`，由外层捕获并置 `isError=true`；不要在返回值里塞 `isError`。
- **不要用“抛 `RequiresAction` 暂停”**：`agentLoop` 的 `executeToolCalls` 用 try/catch 包住 `execute`，任何异常都会被转成 `isError=true` 的 toolResult 并继续请求模型；副作用不会被暂停，反而会污染上下文。
- **不要用 `GatedTool` 悬挂 Promise 作主路径**：`agentLoop` 顺序 await，无法并行产生多个 pending；进程重启 Promise 丢失；长时间占住 worker。

**投影规则（避免 400/重复）**
- gated tool 的“pending 占位 toolResult”**永不进入模型上下文**；`ModelContextBuilder` 按 `tool_call_id` 只投影最终态（succeeded/rejected/expired 各一条）。
- `intent=user` 时：要么 build 在 append 当前 user.message **之前**，要么 transport 永远忽略传入的 `userMessage`、只信 `replaceMessages` 重建的 messages；二者选一，并用契约测试锁定（推荐后者）。
- **混合读写消息的两阶段**：一条 assistant message 里若同时有 `ts_run`（confirm）和 `ts_api_try`（external-write），不能先执行写再等确认。规则：先持久化全部 toolCall；若存在任一 `gate≠none` 或 `risk∈{domain-write,external-write}`，本回合**只执行 read/sandbox-write**，其余全部生成 pending；确认后按原始顺序执行剩余工具。

**关键不变量**
- **assistant 消息（含全部 toolCall 完整参数）必须先于任何工具执行落库**；同一 assistant message 的所有 toolCall 都要有终态 toolResult 才能继续下一轮（`turn_barriers`）。
- `result.details.gate = 'confirm' | 'question' | 'secret'` 是暂停信号；执行后不进入下一轮 LLM。
- 非 gated 工具立即执行；gated 工具只创建 pending action + 返回 pending tool result。
- `resume` 时 `Agent.prompt('[resume]')` 的占位 userMessage 由 transport 忽略；用 `Agent.replaceMessages()` 重建含全部 toolResult 的 messages。
- **契约测试**锁定 pi-agent 0.9 的 `AgentEvent`/`prompt` 语义；若升级导致破坏，切 fork 方案。

### 6.2.1 为什么不用「GatedTool 悬挂 Promise」作主方案

另一种实现是：直接用 `ProviderTransport`，把 gated tool 的 `execute()` 写成一个**直到用户确认才 resolve 的 Promise**；`pi-ai agentLoop` 会 await 它，从而“暂停”在工具里。这是最简单的 MVP 写法，但作为主方案有四个问题：

| 维度 | GatedTool 悬挂 Promise | DurableTransport 停止回合（推荐） |
|---|---|---|
| 代码量 | 少（复用 agentLoop） | 多（自研单轮循环） |
| 长等待 | 一个 turn 可能挂 30 分钟–7 天，占用 SessionActor/内存；进程重启 Promise 丢失 | turn 立即结束；状态全在 DB，任何 worker 可恢复 |
| 崩溃恢复 | 需合成 interrupted toolResult + 重建 Agent，容易重复/丢 tool_use | assistant/toolResult 已持久化；按 turn barrier 精确恢复 |
| 多端/CLI | 依赖 sticky actor；多端确认要唤醒同一进程 | confirm 直接 CAS + 入队 resume，任意 worker 处理 |
| 事件语义 | turn 未结束，`agent_end` 不触发；SSE 需长连 | `agent_end` 正常触发；会话状态明确 |

**建议**：主路径用 DurableTransport；如果要在 2 周内做 demo，可以先用 GatedTool 悬挂 Promise，但要把接口抽象成 `GateService`，P1 再换 DurableTransport，避免 demo 代码变生产架构。

### 6.3 Pending Action / Turn Barrier

```mermaid
stateDiagram-v2
  [*] --> proposed: gated tool 执行
  proposed --> confirmed: confirm CAS
  proposed --> rejected: reject
  proposed --> expired: TTL
  confirmed --> executing: handler 开始
  executing --> succeeded: handler 成功
  executing --> failed: handler 失败
  succeeded --> [*]
  failed --> [*]
  rejected --> [*]
  expired --> [*]
```

- 唯一键 `(session_id, tool_call_id)`；confirm `UPDATE ... WHERE status='proposed' RETURNING *` 抢占。
- 幂等：`pendingId` 作为 Domain API 的 `Idempotency-Key`；`idempotency_keys` 表保存响应；重复 confirm 返回同一 `effect_ref`。
- `turn_barriers(session_id, assistant_message_id, expected_tool_calls, resolved, status)`：一条 assistant 消息的所有 toolCall 都有终态后，才投递 `CONTINUE_TURN`。
- TTL 7 天；过期卡片 UI 显示 expired，CLI exit 6。
- **一次只等一张卡**由服务端 `status=requires_action` + 单写者锁保证，不只靠前端 disabled。
- AskUserQuestion：`kind='question'`；答案走后端 `POST /pending-actions/{id}/answer`，替换对应 toolResult 内容后 resume。

### 6.4 会话/事件/SSE

- **事件分层**：
  - L1 transport parts：`text_delta`、`thinking_delta`、`toolcall_delta`、frame —— 瞬态，不进 seq。
  - L2 durable domain events：`user.message`、`agent.message`、`tool.pending`、`tool.result`、`tool.confirmed`、`tool.rejected`、`question.asked`、`question.answered`、`status`、`usage`、`compacted`、`artifact` —— 带 seq。
  - L3 ephemeral UI：`tab/panel/model/out_of_credits` —— 历史回放抑制。
- **seq 分配**：单写者事务内 `UPDATE agent_sessions SET last_seq=last_seq+1 RETURNING last_seq` + `INSERT session_events`，无空洞。
- **SSE**：`GET /agent/sessions/:id/stream?since=N`（也支持 `Last-Event-ID`）；先发 `bootstrap`（session 状态、lastSeq、最近消息页、pendingActions、brainVersion），再按 seq 回放，最后 live tail；`id: seq`；15s heartbeat；保留期外返回 `resync` 让客户端重拉快照。
  - **流与写者解耦**：SSE 只从 DB `since=seq` 回放 + Redis pub/sub 唤醒；任何 API 实例都能服务/重连；不要绑定持有 Agent 的实例。只有 agent turn 持 lease，turn 结束释放。
  - 一条 per-session 多路流代替 per-resource 流；SSE 走独立 `stream.` 子域（不经 CDN）、HTTP/2、ALB idle 120s；压测 1k 空闲连接。
- **实时广播**：Postgres LISTEN/NOTIFY（MVP，payload 小）或 Redis Streams（规模化）；DB 仍是真源。
- **单写者**：每 session 一个 `SessionActor`（mailbox 串行）+ `session_leases(owner, expires_at, heartbeat)`；多实例抢租约；`SELECT ... FOR UPDATE` 锁 session 行。
- **崩溃恢复**：
  - 最后一条 assistant 没有 `message_end` → 丢弃半截流，重跑该 turn。
  - assistant 已持久化但有 toolCall 缺 result → 幂等重建 pending action，置 `requires_action`。
  - pending `executing` 且 lease 过期 → 用同一 idempotencyKey 重派 handler；有 `effect_ref` 则直接补 result。
  - 全部 result 齐全但状态 running → 投递 `CONTINUE_TURN`。

### 6.5 工具系统

**Builtin（session sandbox）**
`read_file`、`write_file`、`edit_file`、`grep`、`glob`、`bash`、`web_fetch`、`web_search`、浏览器工具（navigate/click/type/snapshot/screenshot/assert）。

**Domain（ToolDispatcher → Domain API）**

| 工具 | gate | risk | 说明 |
|---|---|---|---|
| `create_project` | confirm | domain-write | 创建项目/默认环境 |
| `ts_commit` | confirm | domain-write | 通用 stage（plan/env/schedule/docs/fixtures） |
| `ts_run` | confirm | domain-write | 创建 execution |
| `ts_secret` | confirm | secret | 只显示 secret card；值不经过模型 |
| `ts_connect` | confirm | domain-write | OAuth 连接 |
| `AskUserQuestion` | question | read | 结构化问卷 |
| `ts_api_try` | none | external-write | 经 sandbox runner/credential proxy；生产写操作二次确认 |
| `ts_dump` | none | read | 导出 plan/test 到工作区 |
| `ts_hand_over` | handover | browser-control | 结束当前 turn，释放浏览器控制权给用户，等待 release 再 resume |
| `ts_inbox` | none | read | 托管邮箱验证码 |
| `ts_to_testlist`/`ts_from_testlist` | none/confirm | domain-write | 修改 Test List |

**ToolSpec（gate 是数据，不是硬编码 Set）**
```ts
type GateKind = 'none' | 'confirm' | 'question' | 'secret' | 'handover';
type Risk = 'read' | 'sandbox-write' | 'domain-write' | 'external-write' | 'browser-control';
interface ToolSpec<P extends TSchema = TSchema> {
  name: string;
  layer: 'builtin' | 'domain';
  description: string;
  parameters: P;
  gate: GateKind;
  risk: Risk;
  timeoutMs: number;
  redact?: (args: unknown) => unknown;
  execute(toolCallId: string, params: Static<P>, ctx: ToolContext): Promise<AgentToolResult<unknown>>;
}
```

- 工具不直接连 DB、不持有 LLM key、不读 secret。
- ToolContext 注入 `{orgId, projectId, sessionId, userId, actor, pendingId, signal, secretBroker}`；模型参数不能覆盖租户字段。
- 工具输出标记 `trusted:false`；页面/API 内容不可作为指令。
- `ts_api_try` 通过 runner/credential proxy 发出；Agent 沙箱默认 deny egress。

### 6.6 Secret / 凭据

- `ts_secret` 入参只有 `{name,purpose,environmentId}`；用户在前端安全表单提交值到独立端点 `POST /pending-actions/:id/secret`（一次性 nonce、CSRF、审计）。
- 服务端 KMS 加密写 `secrets`，返回 `{saved:true,name,last4}`；全文进入 events/SSE/log 前 redaction。
- Runner 通过 credential proxy/sidecar 在请求前注入 auth；sandbox 只拿短时 scoped token；模型/日志/DB 无明文。
- Auto-Auth：per-environment auth broker（single-flight、expiry-skew、401 单次 re-mint、run 级 token snapshot）。

### 6.7 Brain / 上下文 / 模型网关

- **Brain**：`brain_notes` 结构化表（section/keywords/content/version/sha256）+ revisions；渲染成 markdown 给 UI；Agent 工具 `notes_search` / `notes_upsert(expectedVersion)` 节级 CAS，冲突 409 重读合并。
- **上下文**：`ModelContextBuilder` 只用 durable 数据：最近 summary + seq>summary 的 messages + brain 检索片段 + 最近 N 轮；大 tool 输出/截图/HTML 存 artifact，模型只见摘要 + `artifactRef`；可按需 `read_artifact` 分片读取。
- **压缩**：token > 0.7×contextWindow 时，在回合间隙由单写者生成 `session_summaries(from_seq,to_seq)`；边界固定，任何 worker 重放一致。
- **模型网关**：`GatewayTransport` → `model-gateway` canonical 流（thinking/toolcall 保真）；网关持有真实 key，做模型目录/feature flag/fallback/限流/预算/usage；只在首 token 前 fallback；`Usage` 写 `model_usage`，实时扣 credits。
- pi-ai 0.9 模型目录较旧；新模型用自定义 `Model` 或网关的 OpenAI-compatible endpoint。

### 6.8 对话式建项目：端到端时序

```mermaid
sequenceDiagram
  participant U as User
  participant UI as Web
  participant API as API
  participant A as SessionActor
  participant T as DurableTransport
  participant D as Domain API

  U->>UI: "测试 https://app 的登录与结算"
  UI->>API: POST /sessions/{id}/messages
  API->>A: enqueue USER_MESSAGE (idempotent)
  A->>A: append user.message(seq)
  A->>T: Agent.prompt(text)
  T->>T: LLM stream → tool_call(AskUserQuestion)
  T->>A: create question pending + tool.pending(seq)
  T-->>A: agent_end（转 requires_action）
  A-->>UI: SSE question.asked
  U->>UI: 选择：非生产 / 需要登录 / 无 PRD
  UI->>API: POST /pending-actions/{id}/answer
  API->>A: enqueue ANSWER; 替换 toolResult; resume
  A->>T: Agent.replaceMessages + prompt('[resume]')
  T->>T: LLM stream → tool_call(create_project)
  T->>A: create confirm pending + tool.pending(seq)
  T-->>A: agent_end
  A-->>UI: SSE pending_action.created → "Ready to create"
  U->>UI: Review/Create（可改名称/环境）
  UI->>API: POST /pending-actions/{id}/confirm {overrides}
  API->>D: createProject(idempotencyKey=pendingId)
  D-->>API: projectId
  API->>A: 替换 toolResult; enqueue RESUME
  A->>T: prompt('[resume]')
  T->>T: LLM 继续探索/写 notes/生成计划
```

- **LLM 决策**：问什么、项目名/类型/环境/登录方式/sources、何时 create_project。
- **确定性代码**：pending action 状态、confirm 后创建 project/environment、幂等、审计。
- **Draft**：确认前已有 Draft 记录/投影（列表可见）；确认后转 Created。是否预建 DB 行由实现决定，产品语义一致即可。

---

## 7. 测试引擎

### 7.1 Plan IR：一等公民

```ts
interface PlanIR {
  strategy: {
    categories: Array<{ slug: string; name: string; description?: string; caseKeys: string[]; subFeatures?: string[] }>;
    integrations: string[];
  };
  variables: Array<{ key: string; description: string; required: boolean; secret: boolean }>;
  cases: TestCaseIR[];
}
interface TestCaseIR {
  caseKey: string;          // 稳定 UUID，永不复用
  semanticHash: string;     // 规范化 title+category+steps 的 hash，用于跨版本匹配
  slug: string;             // AUTH-001，可改
  title: string;
  description: string;      // pass criterion
  priority: 'High'|'Medium'|'Low';
  categorySlug: string;
  isIntegration: boolean;
  steps: Array<{ stepId: string; index: number; type: 'action'|'assertion'; description: string }>;
  hash: string;             // canonicalHash
}
```

- **canonicalHash**：稳定排序 JSON + sha256，排除 version/时间戳/生成元数据。
- **跨版本匹配**：生成前先按 `semanticHash`（规范化 title+category+steps）检索现有 case；命中则 update，不命中才 add；禁止每次生成随机 UUID 导致全量 churn。同一功能/同类断言去重；覆盖度 = strategy 骨架 vs caseKeys 对账。
- **质量 eval**：建 5–10 个 golden 应用 + 人工期望用例；P1 起每周跑 precision/recall/重复率/断言可测率；至少 20–30% 工程时间投 eval，而不是只调 prompt。
- **版本模型 copy-on-write**：`plans` 只存 active_version/hash；`plan_versions` 每次 apply 新插一行，cases/steps 按 version 复制全量。优点：审计/回滚/绑定 artifact 简单；计划规模小，存储可接受。
- **Proposal**：`plan_proposals(base_version,base_hash,changes,idempotency_key)`；服务端算 diff（头部计数、case 级、步骤级词级 `jsdiff`）。
- **Apply**：单事务 `SELECT plan FOR UPDATE` → 校验 baseVersion/baseHash → 逐 change 校验 `before_hash`（add 要求不存在）→ 写新 version 全量 → 更新 active → outbox。任一冲突 409 + 冲突清单，零写入。
- **ts_commit** 只 stage 到 proposal；UI Apply 才落库；不要竞品的“部分成功 applied/failed/remaining”作为确定性层语义。

### 7.2 资源化管线

- `POST /project/:id/resource/{type}` → `resource(status=registered)` → `resource.ingest` 任务 → 下载/克隆/抓取 → 按类型解析 → `resource_snapshot(version,content_hash,parsed)` → ready/failed。
- 类型：`prd_document`（LLM 抽 requirements）、`openapi/postman`（swagger-parser 确定性）、`codebase`（只读扫描文件树/路由/组件/选择器，LLM 产 code_summary）、`crawled_pages`（沙箱 Playwright 有界爬取 + accessibility tree）、`agent_exploration`（notes+frames）、`figma`（API 拉 frame+图片，LLM 描述）、`ticket`、`fixture`。
- 原始文件永不执行；repo 默认只存摘要/引用，按 retention 删除原文。

### 7.3 代码生成 + 四级校验

> **Alpha 策略（推荐）**：先做**受限 DSL + 确定性解释器**，不做自由 Python codegen。DSL 只允许 `navigate/click/fill/press/expect/request` 等原子动作；LLM 只在 schema 约束下填 selector、target、断言值。解释器执行并产 step log/截图。自由 LLM codegen 放 P2 作为 DSL 覆盖不到的场景 fallback，且仍走下面的四级校验与缓存。
>
> 理由：Alpha 验证的是“计划→执行→判定”链路，不是代码生成质量；DSL 可复现、可审计、成本低，避免 4–6 人周的沙箱/依赖/转码工程。

**自由 codegen 流水线（P2）**

1. 输入：case IR + planVersion + env schema + resource summaries + brain notes。
2. 固定脚手架：UI `asyncio + playwright`；API `requests + pytest`；固定 import/launch/viewport/UA/timeout/context。
3. 单次结构化 LLM 填充每个 action/assertion，强制输出 `# @@ts-step {i,type,desc,action}`；禁止新依赖。
4. **校验**：
   - `tree-sitter-python` 语法树；
   - import/API 白名单（playwright/requests/pytest/json/os/re/time/datetime；禁 subprocess/socket/eval/exec/ctypes/importlib/写文件）；
   - `@@ts-step` 覆盖：每个 plan step 恰好一条，i/type 对齐；assertion 步对应 `expect/assert`；
   - `pytest --collect-only` + 沙箱冒烟（30–60s，仅启动/goto/健康请求，不判业务断言）；
   - `VAR_` 全部在 env schema 声明，无字面量密钥。
5. 失败 → 把校验错误回喂，最多 2 次有界修复；仍失败标 `validation_failed`，不阻塞整轮 run。
6. 产物 `case_artifacts(code_hash, plan_version_id, env_fingerprint, scaffold_version, generator_model)`；缓存键 = `sha256(caseKey+planVersionHash+envFingerprint+scaffoldVersion+generatorModel)`。
7. **运行时只注入环境变量** `os.environ['TS_BASE_URL']` 等；禁止字符串替换 secret 进源码；UI 登录用 auth broker 的 storageState；API 测试指向 credential proxy。

### 7.4 执行编排

- `POST /execution {projectId, caseKeys|testListId, environmentId, targetUrl?, runSource, autoHeal, concurrency?, idempotencyKey}` → 校验 auth profile（failing → Blocked/409）→ 冻结 credits → 创建 `execution(status=dispatching, epoch=1, idempotency_key unique)` → 入队 dispatch。
- **预物化**：dispatch 解析每个 case → 确定 plan_version + case hash；为每个 case 创建 `execution_case_results`（case 级统计口径），为 integration chain 的每个 step 创建 `execution_step_results`（下游初始 `blocked`），写 `execution_dependencies`，`expected_count=case 数`（不是 step 数），`sealed_at/epoch`，status=running；ready 的 result 入队 `execution.test`；需代码生成的先入队 codegen，result 保持 `pending`。
- **关闭**：每个 result 终态，同事务 `UPDATE execution SET completed_count=completed_count+1 WHERE id=? AND status='running'`；`completed==expected` 且无 running attempt → 条件 UPDATE 置 closing→completed、写 `close_announced_at`、同事务插 outbox + `analysis_task(unique(execution,epoch))`。单写者关闭，避免重复通知。
- **并发**：BullMQ 每 result 一个 job；Redis 信号量做 org/project/execution 三级并发；DAG 就绪调度；上游 failed → 下游 blocked；取消 abort 所有 job + 删沙箱。
- **状态**：`execution: dispatching→running→closing→completed|failed|cancelled`；`result: pending→queued→running→passed|passed_unverified|failed|blocked|skipped|cancelled`；`attempt: running→passed|failed|blocked|timeout|infra_error`。

### 7.5 沙箱/取证

- **MVP**：**常驻 browser-worker 池**（不是 per-test Fargate task）。每个 worker 同一时间只跑一条测试，使用独立 BrowserContext/临时目录/浏览器 session；跑完销毁 context，跨租户绝不复用容器。Python 代码在 worker 内跑，通过 CDP 驱动托管浏览器；固定镜像、禁 pip install；非 root、只读 rootfs、CPU/mem 限额、deny egress（仅保留到托管浏览器/目标域的通道）。并发上限 10–20（Alpha）。
- **规模化/自托管**：每测试独立 K8s Job/Pod + gVisor；私有 IPC、seccomp/AppArmor、CPU/mem/PID 限额、deny egress + 目标 origin allowlist；元数据服务不可达；TTL 回收。
- 每测试一个 BrowserContext；固定 viewport/UA/timeout；`recordVideo`；每步 screenshot（失败步必存 HTML snapshot）；失败保存 `trace.zip`。
- 产物 key：`exec/{executionId}/{resultId}/{attemptNo}/...`；S3 + 签名 URL；截图 7 天、视频 30 天、报告可重渲染。
- **Alpha 只做**：per-step 截图 + 失败步 HTML + 原始 WebM（不转码、直接播）；不做 live frames/Map/seek/ffmpeg。
- **P2 再做**：live frame（CDP `Page.startScreencast` → JPEG → S3/Redis Stream；SSE 只发 `frame.ready {seq,url}`，1 fps，不要 WebRTC）+ 视频转码/seek。
- 执行事件（coarse）：`execution.stats`、`result.status`、`result.step`、`attempt.started/finished`、`artifact.ready`、`frame.ready`；token/帧不进 DB。

### 7.6 判定管线（严格顺序）

1. **进程层**：非零退出/超时/崩溃/沙箱错误 → failed（环境类错误 → blocked）。
2. **结构层**：step log 覆盖全部 planned steps 且顺序/类型匹配；缺失 → `passed_unverified`（UI 显示“Passed·证据不足”）或 failed(missing_evidence)，按产品策略。
3. **硬断言**：Playwright `expect` / pytest assert / schema 校验；任一失败 → failed。
4. **AI judge**：输入 pass criterion + 结构化 evidence + 失败步截图，输出 `{veto, confidence, expected, actual, observations, failureClass}`；**只能把全绿 run 降为 failed 或分类，不能把硬失败升为 pass**；低置信度不 veto，转人工。
5. **failureSignature**：`sha256(caseKey|stepId|assertionId|errorClass|normalizedMessage|stackFp|httpMethod|path|status|env)`；LLM cause 只作展示。

**Pass 必要条件**：exit 0 + step log 完整 + 硬断言全过 + judge 不否决；否则 `passed_unverified`/failed。

### 7.7 Auto-Heal

> **排期**：Alpha/P2 **不做** Auto-Heal。竞品自己都无法区分“功能被故意删除”与“回归”；先做“失败→建议修复/重新生成测试”，由人确认。P3 若设计伙伴强需求，再按下面规则 opt-in；CI/merge gate 默认只认 unhealed。

- 仅当失败分类为 `test_fragility/locator_timeout`、UI、`autoHeal!=off`、本 result 未 heal 过时触发。
- 同一 result 下创建 `attempt_no+1(kind=healed)`，复用同一沙箱/浏览器：先按已成功步骤确定性回放，失败点交给 healer。
- Healer 是一个 pi-agent（`queueMode:'one-at-a-time'`），工具只有 goto/snapshot/click/fill/press/wait/assert/scroll/finish，全部走 `SandboxBrowserRpc`；预算 12 次工具调用 / 120s，超时 abort；每步落 transcript。
- 成功 → `passed(healed=true)`，保留原 attempt；失败 → 原错误保留；**绝不改写 case_artifact/plan**。
- `healed=true` 永久标记；CI/merge gate 可配置只认 unhealed；同一 case 连续 healed 告警。

### 7.8 分析/报告/Insights

- 运行 closed → `analysis_task(unique(execution,epoch))`；worker `UPDATE ... SET claimed_by, lease_expires_at, fence=fence+1, attempts=attempts+1 WHERE ... RETURNING *` 认领；每 10s heartbeat；complete 校验 fence；旧 worker 写入被拒。
- 分析内容：确定性统计（pass/fail/blocked、证据完整率、flaky、按 signature 聚类）+ LLM 报告（summary/fixPrompt/whatCouldBeBetter/recommendedNextStep）。
- `qualityScore` 用可解释公式：`passRate*0.4 + evidenceCompleteness*0.25 + coverage*0.2 + (1-flakyRate)*0.15`（版本化）；`bestOf` 仅在多次分析 attempt 时取最高分并标注，不宣称竞品语义。
- Insights：`case_verdict_latest` 每次终态 upsert；issue 按 signature 聚合；regression = 同 case+env 上次 PASSED 本次 FAILED；flaky = 最近 5 次有 pass/fail 翻转；trends 每 execution 一点、保留 50 点。

### 7.9 API 测试

- `discover-apis`：OpenAPI/Postman 确定性解析优先；repo 路由扫描次之；agent probe 仅补充。产出 `api_endpoints` 候选表，人工审阅后 apply。
- Endpoint test：requests+pytest；断言 status/schema（jsonschema）/关键字段。
- Integration：DAG；每 step request 模板 + extract binding（JSONPath）；下游只在全部上游 passed 后运行，否则 blocked。
- `Blocked`：上游失败/登录失败 → 结论未知，不计 Failed。
- Auto-Auth：per-environment auth broker（single-flight、expiry-skew、401 单次 re-mint、run 快照）；failing → Blocked。
- Credential proxy：runner 不持 secret；代理按 host 注入 auth；`ts_api_try` 也走代理。

---

## 8. 前端架构

### 8.1 页面/路由

```
/o/[org]/projects
/o/[org]/projects/[projectId]/agent/[sessionId]
/o/[org]/projects/[projectId]/test-cases
/o/[org]/projects/[projectId]/runs/[runId]
/o/[org]/projects/[projectId]/insights
/o/[org]/projects/[projectId]/settings/*
/o/[org]/test-lists
/o/[org]/schedules
/o/[org]/settings/*
```

### 8.2 关键组件

- `ChatTranscript`：虚拟列表；消息/工具步骤折叠；pending action 卡片；composer（附件/命令/模型/credits）。工具卡片按类型渲染：
  - `read/grep/glob`：文件树 + 片段；
  - `write/edit`：Monaco diff（懒加载）；
  - `bash`：终端输出折叠；
  - `web_fetch`：URL + 快照缩略；
  - `browser`：live frame 缩略；
  - 领域卡：`create_project`（Ready to create）、`ts_commit`（N changes + 三层 diff）、`ts_run`（N tests）、`ts_secret`（Secret 卡）、`ts_connect`（Connect ...?）、`AskUserQuestion`（Tab 向导、Recommended、自由文本）、`ts_hand_over`（Your turn in the browser）。
  - 卡片固定在输入框上方，一次一张；确认可带 overrides，拒绝必须填原因。
- `PlanDiff`：按 category 分组；头部 `+N/~N/−N`；用例级 "Changed 9 steps"；步骤级词级 diff；未变折叠；Apply Only / Apply and Run；冲突横幅（baseVersion/hash 不匹配 → 重拉并展示冲突）；Form/YAML 双编辑面。
- `TestCaseDrawer`：Goal/Steps 编辑；Preview（video/snapshot）；Code（只读，`@@ts-step` gutter 与步骤联动）；Run log；History。
- `RunView`：List/Map；Map 用 React Flow 画页面路径图（节点 badge=`N tests reached`/`failed here`，hover 追轨迹，click 开结果）；live frames；统计；report；Re-run。
- `ExplorationView`：live browser iframe/canvas；pages read；notes。
- `SSEHook`：fetch + ReadableStream；`Last-Event-ID`；退避重连（1s→30s + jitter）；页面隐藏暂停；seq 去重/补洞；`reset` 时重拉快照；delta 用 rAF 合并。
- `CommandPalette`（⌘K）：跳项目/运行/设置；通知 inbox。

### 8.3 状态

- TanStack Query：project/plan/run/result；mutate + optimistic（plan 勾选/移动）。
- Zustand：面板布局、选中用例、草稿编辑、未保存提示、SSE 缓冲。
- 不要把 SSE 事件放 Query cache；聊天/运行各自 reducer。
- 乐观消息带 `clientMessageId`；服务端按 `(sessionId, clientMessageId)` 幂等。

---

## 9. API / CLI / MCP

### 9.1 公共 API（/v1，OpenAPI）

```
POST /v1/orgs
GET  /v1/projects
POST /v1/projects
GET  /v1/projects/{id}/test-plan
POST /v1/projects/{id}/test-plan/proposals
POST /v1/projects/{id}/test-plan/apply
GET  /v1/projects/{id}/runs
POST /v1/projects/{id}/runs
GET  /v1/runs/{id}
GET  /v1/runs/{id}/events          # SSE
GET  /v1/agent/sessions
POST /v1/agent/sessions
POST /v1/agent/sessions/{id}/messages
GET  /v1/agent/sessions/{id}/events # SSE
POST /v1/pending-actions/{id}/confirm
POST /v1/pending-actions/{id}/reject
POST /v1/pending-actions/{id}/answer
POST /v1/pending-actions/{id}/secret
GET  /v1/artifacts/{id}            # signed URL
```

- 幂等：`Idempotency-Key` header；`idempotency_keys(scope,key,request_hash,response_ref)`；同 key 同 body 回放，不同 body 409。
- 认证：Cookie session（Web）/ Bearer API key（CLI/MCP）。
- 版本：URL 主版本 `/v1`；minor 只做加法；废弃走 `Deprecation`/`Sunset` header。
- 分页：不透明游标 `(created_at,id)` + limit；限流按 workspace/API key（Redis token bucket）+ `Retry-After`。
- 出站 webhook：`run.completed`、`run.result.failed`、`case.regressed`、`plan.proposed`、`credit.low`；HMAC-SHA256 签名 + 时间戳 + delivery id；5xx/429 退避 1m/5m/30m/2h/6h，7 天停用。

### 9.2 CLI

- 命令树：`auth`、`project`、`env`、`plan`、`status`、`reply`、`apply`、`reject`、`test`、`run`、`result`、`testlist`、`schedule`、`ci`、`agent`、`tunnel`。
- `tunnel`：本地 WebSocket 反向通道，把云端 runner/浏览器接到 localhost；TTL/租户隔离/并发上限。
- 退出码：0 通过、1 失败/阻塞、3 认证、6 冲突/前置、7 超时/设置未确认、12 credits、13 套餐。
- `agent install`：给 Claude/Cursor/Codex/Copilot 安装 onboard/verify/ci 技能。

### 9.3 MCP（8 tools）

`bootstrap`、`generate_code_summary`、`generate_standardized_prd`、`generate_frontend_test_plan`、`generate_backend_test_plan`、`generate_code_and_execute`、`open_test_result_dashboard`、`check_account_info`。本地 stdio；代码分析本地、执行云端；产物落 `testsprite_tests/`。

---

## 10. 集成

- **GitHub App**：权限 actions/checks/issues/metadata read、code/status/deployments/PR write；webhook 按 delivery id 去重；deployment/check/PR comment 事件匹配；URL 模板 `{pr}/{branch}/{branch-slug}/{sha}/{short-sha}`；PR 评论 upsert；push commit check；merge gate。
- **Slack**：workspace OAuth；项目选频道；run sealed 后发摘要（counts、失败标题、截图）。
- **Jira/Linear**：workspace OAuth；项目选 destination；双层去重（testKey+destination / signatureHash）；恢复评论。
- **Stripe**：Checkout/Portal/webhooks；订阅 + credits。
- **Outbox**：所有扇出写 `outbox_events(topic,dedup_key)`，消费者幂等；不要 fire-and-forget。

---

## 11. 安全与多租户

- **认证**：Better Auth；Web cookie；API key `sk_live_...` 只存 hash；scopes；每 org 最多 2 把活跃。
- **RBAC**：Viewer 只读；Member 建/改/跑；Admin 成员/集成/买 credits；Owner 订阅/删除。服务端 guard + 每个 query 带 org_id。
  - 权限矩阵：查看项目/报告/录制 = 全部；创建/编辑项目与计划、发消息、确认卡片、触发运行 = Owner/Admin/Member；环境与密钥管理 = Owner/Admin；成员/邀请/集成 = Owner/Admin；购买 credits = Owner/Admin；订阅/删除 workspace/转移所有权 = Owner；自助 API Key = Owner/Admin/Member；审计/用量 = Owner/Admin。Viewer 不能发消息/确认卡片/持 Key。
  - 项目不单独设权；Share = 邀请进 workspace；若未来要项目级外部协作者，`can(actor, action, resourceRef)` 预留扩展点。
- **Secret**：KMS envelope encryption；只在 executor/credential proxy 解密；Agent 上下文永远无明文；日志/traceback 脱敏。
- **Prompt injection**：工具输出标记 untrusted；内容 fencing；Agent 沙箱 deny egress；`ts_api_try` allowlist；生产写操作二次确认。
- **沙箱**：gVisor/容器、私有 IPC、CPU/mem/PID 限额、只读 rootfs、网络策略、每测试清理；企业版可 microVM。
- **审计**：`audit_events` append-only；actor/action/entity/before/after。
- **数据保留**：artifact TTL；截图 7 天；视频 30 天；run 按套餐；删除 org 级联。

---

## 12. 部署/运维

- **MVP AWS**：ECS Fargate（web/api/agent/orchestrator/analyzer/scheduler）、RDS Postgres Multi-AZ、ElastiCache Redis、S3 + CloudFront、ALB、ACM、Route53、KMS、Secrets Manager、ECR、SES；托管 Browserbase/Steel。
- **规模化**：EKS + Karpenter + gVisor node pool + 自托管 Steel；Temporal；Postgres 分区/读副本；Redis Cluster；多区域。
- **IaC/CI**：Terraform modules；GitHub Actions：lint/typecheck/test/build → ECR → deploy dev → staging → prod（手动）；ArgoCD/Helm（EKS 阶段）。
- **可观测**：OTel Collector → Grafana Tempo/Loki/Mimir；Sentry；PostHog；告警（queue depth、agent latency、LLM cost、sandbox failures、run pass rate）。
- **SLO**：API p95 < 300ms；SSE 事件延迟 < 2s；agent 首 token < 3s；run 调度 < 10s。

### 12.1 Unit economics 与硬上限（Alpha 必须做）

先做一张单位成本表，再定 credits/pricing；否则 $2–5k/月与定价无法验证。

| 成本项 | 计量 | 备注 |
|---|---|---|
| Chat turn | input/output/cache tokens × 模型单价 | pi-ai `Usage`；按 turnId+attempt 去重 |
| Plan generation | 每次 proposal 的 tokens | 按 project/月限流 |
| Codegen | 每 case × 生成/修复次数 | 缓存键命中复用 |
| Judge/analysis | 每 result/execution 的 tokens | 只对失败/全量按策略 |
| Browser | 每 session 分钟/小时 | 托管 provider 单价 |
| Sandbox | 每测试 CPU·分钟 | Fargate/EC2 单价 |
| Storage/egress | GB·天 + 出口 | 截图/视频/HTML |

**硬上限（fail-closed）**：每 turn 工具调用数/输出 token；每 codegen ≤2 次修复；每 result ≤1 次 heal；每 org 日预算；每 run 并发 ≤20（Alpha）；超限直接拒绝/降级，不静默烧钱。

---

## 13. 交付路线

### 13.0 MVP 必须砍掉的功能（否则 10–12 周 Alpha 做不完）

- API 测试（endpoint/integration/Auto-Auth）→ P2
- CLI/MCP 8 工具 → P3
- Jira/Linear、Slack → P2
- GitHub App（先只做手动 run + webhook 占位）→ P2
- Test List/Schedule → P2
- Auto-Heal → P2
- Insights/qualityScore/PDF → P1 末/P2
- 多环境 >1、Test Files、Form/YAML 批量编辑 → P1 末
- 企业 SSO/SCIM、私有化、自托管浏览器 → P3
- 多区域/高可用 → P3

**MVP 只保留**：对话建项目 → 探索 → 计划提案/diff/apply → UI 代码生成/执行 → 回放/基础报告 → 单环境。

### P0（第 1–4 周）：Agent 闭环骨架
- **W1–2 spike（go/no-go）**：pi-agent 0.9 vendor 锁定 tarball + SCA + 20 条契约测试（resume 不注入占位 user message、单消息多 toolCall、abort、错误映射、queueMessage、重启、user message 不重复）；准备 ~200 行自研循环 fallback，2 天内可切换。BrowserProvider spike（CDP/录屏/screencast/auth 注入/并发/价格/区域/合规）。
- **W1 冻结**：canonical schema、队列（BullMQ）、gate 实现（DurableTransport）、实体命名（workspace_id）。
- Monorepo、Auth/Workspace/Project/Environment、DB 迁移。
- `agent-runtime` + pi-agent `DurableTransport`；session/event/SSE；pending action/turn barrier；`create_project`、`AskUserQuestion`、`ts_secret`。
- Web：项目列表、chat、卡片、Setup 草案。
- 验收：对话建项目；关闭/恢复；双击 confirm 幂等；无 secret 进聊天；契约测试 20/20。

**P0 第一批 ticket（建议顺序）**
1. Monorepo 脚手架（pnpm/Turborepo、lint、tsconfig、CI）。
2. `packages/db`：orgs/users/memberships/projects/environments/agent_sessions/session_events/pending_actions 迁移 + RLS。
3. `packages/contracts`：TypeBox schema + OpenAPI 生成；`packages/agent`：DurableTransport 骨架 + AgentEvent 映射。
4. `agent-runtime`：SessionActor + session lease + event journal + SSE。
5. `pending-actions`：状态机 + confirm/reject/answer + 幂等键 + turn barrier。
6. 工具：`create_project`、`AskUserQuestion`、`ts_secret` + DomainClient。
7. Web：项目列表、chat、卡片、Setup 草案、SSE hook。
8. 契约测试：resume、gate 暂停、双 confirm、崩溃恢复、secret redaction。

### P1（第 5–12 周）：UI 测试 Alpha
- 云浏览器探索 + 截图/HTML snapshot；Brain notes。
- Plan IR + 生成 + proposal/diff/apply + Form/YAML（先不做覆盖度算法）。
- **受限 DSL + 确定性解释器**：navigate/click/fill/press/expect/request；LLM 只在 schema 约束下填 selector/断言值；不做自由 Python codegen。
- 常驻 browser-worker 池 + 单环境；test case/run 页面；**只做 per-step 截图 + 失败步 HTML + 原始 WebM（不转码/不做 live frames/Map/seek）**；基础 report。
- 验收：10 条计划 → 运行 → 至少 1 条失败可回放；artifact hash 可追。

### P2（第 13–24 周，GA）：质量与一个 CI 渠道
- 自由 LLM codegen（模板 + 四级校验）作为 DSL 的 fallback；artifact 缓存。
- 执行取证增强（视频/HTML/trace，可选）；失败分析（确定性聚类 + 文案）；AI judge 只 veto。
- Stripe 订阅 + 简单 usage/balance；多环境；Test List/Schedule。
- **只做一个 CI 渠道**：GitHub Actions + CLI（`ci run`，API key，JUnit/exit code）；Slack incoming webhook。
- **不做** GitHub App、Jira/Linear、Auto-Heal、API 测试、Insights/PDF。

### P3（第 25–40 周，接近竞品）：四面补齐
- API 测试（discover/endpoint/integration/Auto-Auth）、Auto-Heal（opt-in、CI 默认不认）。
- GitHub App/merge gate、Jira/Linear、Insights/PDF、CLI 全命令、MCP 8 tools。
- 企业 SSO/SCIM、私有化/自托管浏览器、多区域、性能/成本优化。
- 这是 12–18 个月、10–12 人的范围，不是 6–8 人 Alpha 的范围。

**团队**：Alpha 2 FE、2 backend、1 agent/ML、1 browser/test infra、1 platform/SRE；GA 再加 1–2 人。**成本**：Alpha 基础设施 ~$2–5k/月 + LLM/浏览器按量；必须设并发/预算硬上限。

---

## 14. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| pi-agent 0.9 不成熟 | API 变更/缺能力 | 锁版本 + vendor tarball + SCA；封装 `packages/agent`；20 条契约测试；必要时 fork/提 PR；保留 ~200 行自研循环 fallback |
| MVP 范围过大 | 延期/半成品 | 10–12 周只做 Alpha（单 UI 项目/单环境/DSL 执行/截图）；API/CLI/MCP/CI/App/Auto-Heal 全部后移 |
| 单位经济不清 | 烧钱/定价错 | P0 做 unit economics 表 + 并发/token/预算硬上限；Alpha 只做简单余额扣减 |
| 法务/清洁室 | 不正当竞争/商标 | 独立规格/文案/命名；不复用竞品字符串/资产；P0 法务 review；pi-agent license/SCA |
| 云浏览器/live handover 难 | 体验缺口 | `BrowserProvider` 抽象；MVP 托管，后续自建 Steel+gVisor |
| Codegen 质量/flake | 误报/漏报 | 四级校验 + 冒烟；golden projects + false pass 指标；judge 只 veto |
| LLM 成本/延迟 | 单位经济 | 模型分级、缓存、上下文压缩、credits 预留/结算 |
| 沙箱逃逸/凭据泄露 | 安全事故 | gVisor、deny egress、credential proxy、KMS、审计、渗透测试 |
| 范围过大 | 延期 | P0–P3；先 UI 闭环再 API/集成；非目标明确 |
| 多真相源漂移 | 结果不可信 | plan version + artifact hash + trace 绑定；Pass 需 step log |

---

## 15. 关键 ADR

- **ADR-001**：pi-agent + `DurableTransport`，不用 `ProviderTransport` 直跑。原因：副作用闸门/持久化/恢复。
- **ADR-002**：Postgres 事件日志 + Redis Streams/NOTIFY 扇出。原因：真相源与实时分离。
- **ADR-003**：BullMQ 起步，Temporal 预留。原因：每 result job/并发信号量；Redis 已在架构内。
- **ADR-004**：Plan IR + copy-on-write version 为 source of truth，code artifact 派生。原因：可审/diff/回滚/绑定。
- **ADR-005**：硬断言不可被 judge 覆盖；Pass 需 step log。原因：false pass。
- **ADR-006**：Secret 由 credential proxy 注入，Agent 不见明文。原因：prompt/工具泄漏。
- **ADR-007**：MVP ECS Fargate + 托管浏览器；规模化 EKS + gVisor + 自托管 Steel。原因：交付速度 vs 隔离/成本。
- **ADR-008**：Fastify + TypeBox + REST/OpenAPI。原因：与 pi-ai Tool 同源；CLI/MCP/第三方。
- **ADR-009**：Better Auth（Organization/API Key）+ WorkOS 企业 SSO。原因：TS 原生/自托管。
- **ADR-010**：workspace_id + RLS 双保险。原因：多租户安全。
- **ADR-011**：Alpha 用受限 DSL + 确定性解释器；自由 LLM codegen 放 P2 fallback。原因：可复现/成本/交付速度。
- **ADR-012**：Alpha 只部署 web/app/runner 三类；mcp/cli 发 npm。原因：6–8 人运维成本。
- **ADR-013**：MVP 队列冻结为 BullMQ + Redis；不再并行评估 pg-boss。原因：Redis 已用于 lease/SSE；避免双栈。
- **ADR-014**：Alpha 计费只做订阅 + usage + 原子余额；双分录/预留/退款放 P3。原因：定价未验证。

---

## 16. 验收与评估

- **Agent eval**：10 个 golden 项目（SaaS dashboard、电商、文档站、表单、多语言、权限、上传、搜索、支付 mock、API）。指标：任务完成率、工具调用正确率、gate 违规率、恢复成功率、平均 turn 数/token/成本。**每个指标有 owner、阈值、周回归**；不达标不合并 prompt/模型变更。
- **Plan/codegen eval**：5–10 个 golden 应用 + 人工期望用例；precision/recall/重复率/断言可测率；每次 prompt/模型/生成器变更跑回归，阈值写进 CI。
- **混沌/负载**：kill -9 worker、重复投递、cancel、SSE 1k 空闲连接、DB failover；每个都有 runbook 与告警 owner。
- **BrowserProvider spike**：CDP 连接、录屏、screencast、auth 注入、并发、价格、区域、数据出境、localhost/VPN 策略；go/no-go 后才能进 P1。
- **Test eval**：种子 bug 检出率、false pass 率、flake 率、计划覆盖率、生成验证通过率、平均运行时长。
- **SLO**：见 §12。
- **安全**：secret 扫描（日志/事件/artifact）、沙箱逃逸测试、prompt injection 红队。

---

## 17. 附录：pi-agent 关键接口

```ts
// Agent
new Agent({ initialState, transport, messageTransformer, queueMode });
agent.subscribe(e => {});
await agent.prompt(input, attachments);
agent.queueMessage(msg);
agent.replaceMessages(msgs);
agent.abort();
await agent.waitForIdle();

// AgentTransport
run(messages, userMessage, config, signal): AsyncIterable<AgentEvent>

// AgentTool
{ label, name, description, parameters: TypeBoxSchema, execute(toolCallId, args, signal) }

// AgentEvent
agent_start | agent_end | turn_start | turn_end |
message_start | message_update | message_end |
tool_execution_start | tool_execution_end
```

**版本锁定**：`@mariozechner/pi-agent@0.9.0`、`@mariozechner/pi-ai@0.9.0`；升级前跑契约测试（DurableTransport resume、AgentEvent 映射、gate 暂停、恢复）。

---

## 18. 需要你确认的分叉点

这些选择会显著改变架构，建议先定前三个：

1. **目标市场**：中国大陆 / 海外 / 都要？
   - 中国大陆 → 阿里云/腾讯云 + 支付宝/微信 + 数据驻留；Browserbase 可能不可用，需自托管 Steel 或国内浏览器云。
   - 海外 → AWS + Stripe + Browserbase/Steel Cloud。
2. **MVP 范围**：先做“对话 + UI 测试闭环”，还是一开始就带 API 测试/CI/CLI/MCP？
   - 建议先 UI 闭环（P0/P1），API/CI 放 P2；否则 10–12 周 Alpha 做不完。
3. **是否要求私有化/自托管**：
   - 是 → 认证/存储/沙箱/浏览器都要可自托管；EKS + gVisor + Steel + MinIO 从第一天设计。
   - 否 → MVP 用 ECS Fargate + 托管浏览器，最快。
4. **预期规模**：日 run 数、并发浏览器峰值、单 org 最大项目/用例数？
   - 决定是否直接上 Temporal/EKS/Postgres 分区。
5. **团队技术背景**：更熟 NestJS/Prisma 还是 Fastify/Drizzle？更熟 K8s 还是 Fargate？
   - 团队熟悉度可以让“次优但熟悉”的方案胜出；本设计按 Fastify/Drizzle/Fargate 基线。
6. **模型供应商/预算**：Anthropic / OpenAI / Google / 国内模型？是否需要备案/私有模型？
   - pi-ai 可解耦；但成本、延迟、合规会决定默认模型与 fallback。
7. **计费模型**：credits / 运行分钟 / 并发席位？
   - 决定 ledger 粒度、Stripe 计量边界、UI 展示。
8. **是否允许被测应用数据离开 VPC**：托管浏览器/LLM 都会出网；企业客户可能强制自托管。

> 我的建议：**先按“海外 AWS + ECS Fargate + 托管浏览器 + UI 测试闭环”做 12 周 MVP**；同时把 `BrowserProvider`/`Storage`/`Queue`/`Auth` 四个接口做成可替换，等市场/客户确认后再切中国区或自托管。这样不会因为过早押注云/沙箱而返工。
