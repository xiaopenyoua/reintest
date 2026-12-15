# team-collaboration ↔ reintest 联动方案

状态：设计定稿（2026-12-11）
范围：team-collaboration（`/Volumes/ssd/projects-work/team-collaboration`）与 reintest（`/Volumes/ssd/projects-work/reintest`）

## 0. 运行开关（2026-12-15 临时关闭）

team 联动默认关闭，代码逻辑保留：

- 开关：`TEAM_INTEGRATION_ENABLED`（默认 `0`）；设为 `1` 且配置 `TEAM_API_URL` 时恢复全部联动。
- 关闭时 `GET /v1/me`、`GET /v1/projects` 直接读本地投影，不要求 team JWT，也不返回 `502 team_unavailable`。
- 关闭时所有出站同步（身份、项目、用例、运行、报告、outbox、健康检查）不发请求；`/v1/integrations/team/health` 返回 `enabled=false`。
- 关闭期间工作区/项目仍只读（405），不恢复本地新建。

## 0. 已锁定决策

1. team 是「应用 / 项目 / 成员」的唯一事实源。reintest 只读，不再创建、编辑、删除工作空间和项目。
2. team 的「应用」= workspace；「项目」= project。reintest 的 `workspaces.id` / `projects.id` 直接使用 team UUID，不建映射表；额外保存 `team_workspace_slug`。
3. reintest 读写 team API 一律透传当前登录用户的 Keycloak JWT。不引入服务账号，不引入 API Token。
4. reintest 的「创建项目」改为「在已选 team 项目下创建测试环境」。环境只存 reintest。
5. team「新测试」(qa) 去掉测试套件概念：用例、项目级运行、结果、步骤、HTML 报告。运行直接挂项目。testhub「测试」原样保留、一行不动。
6. team「新测试」数据全量清空并重构；执行前必须备份 + 归档。
7. reintest 历史数据全部删除重来：清空 28 张业务表，保留 `users` 与 drizzle 迁移表，并清理产物文件。
8. 同步时机：本地数据库写入成功时，立即用当前用户 JWT 调 team 存一份。team 失败不影响本地成功，进入待同步队列，下一次该用户认证请求补投。
9. 最终测试与验收：只用 `browser-skill` 打开两边 Web 实测，禁止 Playwright。验收账号只从 `E2E_*` 环境变量读取，不写入仓库、文档、日志或截图。

## 1. 目标与非目标

目标：

- 用户在 team 能看到哪些应用和项目，在 reintest 就看到哪些；成员和角色以 team 为准。
- reintest 不再拥有工作空间/项目的写权限，只保留测试环境、用例编辑、执行、报告。
- 测试用例、运行、结果、步骤、HTML 报告在 reintest 产生后立即镜像到 team「新测试」，team 只读展示。
- 两边迁移可执行、可回滚、可对账，并留下文档。

非目标（第一期）：

- 不同步截图/视频。
- 不同步测试环境本身。
- team 不触发执行、不反向同步到 reintest。
- 不支持「仅项目成员、非工作区成员」的用户在 reintest 登录。
- 不做纯后台无人值守同步（没有用户 JWT 时不发送）。

## 2. 架构

```
Keycloak realm=project（同一 realm，不同 client）
        │
        ├── team Web  (client=team-collaboration-frontend)
        │      └── /reinplan/api/v1 → team API :35248
        │
        └── reintest Web (client=reintest) → reintest API
               ├── 读：透传用户 JWT → team GET /api/v1/workspace
               │                              /api/v1/workspace/{slug|uuid}/projects
               └── 写：本地事务提交后，同一请求内用用户 JWT
                       → team /api/v1/project/{uuid}/qa/sync/*
```

关键点：

- reintest 调 team 的所有项目级请求必须带 `X-Workspace-Slug`，否则 team 权限中间件只认 `project_members`，工作区管理员会被 403。
- team 不可用时 reintest 返回 `502 team_unavailable`，不回退本地旧数据，不自动创建 Personal 工作区。
- team 认证保持原样：reintest 用当前用户 Keycloak JWT 调 team 的正常 API；项目级请求带 `X-Workspace-Slug`。team 现有认证中间件、超管来源、权限中间件都不改。已知的跨工作区 IDOR 与 `azp` 不校验是 team 既有风险，单独记录，不在本次改动范围内。

## 3. 数据模型映射

| reintest | team「新测试」 | 说明 |
|---|---|---|
| `workspaces` | `workspaces` | `id` 相同；保存 `team_workspace_slug` |
| `projects` | `projects` | `id` 相同；`team_present=false` 表示 team 已不可见 |
| `test_cases`（仅 active plan version） | `qa_cases` | `qa_cases.case_id = caseKey`；`source='reintest'` |
| `test_case_steps` | `qa_case_steps` | `step_index` / `type` / `description` 一一对应 |
| `executions` | `qa_runs` | `external_run_id = executions.id`；唯一键 `(project_id, source, external_run_id)` |
| `execution_case_results` | `qa_run_results` | `case_key` 保存 caseKey；`case_id` 保存 `qa_cases.id`（UUID） |
| `result_steps` | `qa_run_steps` | 每 case 每 step 一行；唯一 `(run_id, case_key, step_index)` |
| `artifacts(kind=report)` | `qa_reports` | HTML 内容或对象存储 key + `sha256` + `size` |

语义写死：

- `qa_cases.case_id` 是文本业务键，等于 reintest `caseKey`。
- 用例没有版本号：`caseKey` 是唯一身份，编辑原地更新；本地 `plan_versions` 只是提案/审计快照，不参与 team 身份，也不复制出"用例版本"。
- `qa_run_results.case_id` / `qa_run_steps.case_id` 是 `qa_cases.id`（UUID），不是 caseKey。
- 用例重命名保持身份：`qa_cases.case_id` 原地更新，`qa_cases.id` 不变。
- 用例删除为软删除：`deleted_at` 非空，历史运行仍可 join。

## 4. 同步协议

### 4.1 触发时机

- 用例创建/编辑/删除、步骤变更：本地事务提交后，同一请求内立即调 team。
- plan apply / active version 切换：同一请求内对比新旧 active version，新增 upsert、移除软删。
- execution 创建：同一请求内同步 `qa_runs`（running）。
- execution 完成、结果和报告写入：runner 没有用户 JWT，无法在同一时刻调用。用户下一次刷新/轮询运行页时，用该请求的 JWT 立即同步（通常几秒内）。
- 环境：不同步。

### 4.2 失败处理

- 本地事务先成功；team 调用失败不回滚本地。
- 写入 `team_sync_outbox`（不存 token），状态 `pending`；下一次该用户认证请求补投。
- 401：保持 pending，等待用户重新登录；403/404：标记 `dead` 并告警；409：按语义处理（用例不存在先发用例）；5xx/超时：指数退避，最多 8 次，之后 `dead`。
- 幂等：team 侧按 `(project_id, source, case_id)`、`(project_id, source, external_run_id)`、`(run_id, case_key)`、`(run_id, case_key, step_index)` upsert。
- outbox 对同一 `(entity_type, entity_id, operation)` 只保留一条 pending。

### 4.3 状态映射

| reintest | team |
|---|---|
| dispatching / running | RUNNING |
| completed | COMPLETED |
| failed | FAILED |
| cancelled | CANCELLED |
| passed | PASS |
| failed | FAIL |
| skipped | SKIP |
| blocked | BLOCKED |
| pending / running | RUNNING |

## 5. reintest 只读边界

必须同时封住四层：

1. 前端：无「新建工作区 / 新建项目 / 重命名 / 删除项目」入口；`/projects/new` 重定向。
2. 后端：`POST/PATCH/DELETE /v1/workspaces`、`POST/PATCH/DELETE /v1/projects` 返回 405。
3. 会话：`POST /v1/sessions` 必须带 team `projectId`，不再创建 draft project。
4. Agent：移除 `create_project`；保留 `update_environment`，新增 `create_environment` 薄封装。

保留可写：

- `POST/PATCH/DELETE /v1/projects/:projectId/environments`
- 测试用例、计划、运行、报告、测试列表、排期

## 6. 迁移与清库

### 6.1 team

1. 备份全库与 `qa_*` 子集，校验可恢复。
2. 全量归档 `qa_*` 到 `qa_archive_<date>`，再清空 `qa_*`。
3. 新增 `043_qa_project_runs.sql`（`migrations/` 与 `migrations-kingbase/` 双份、内容一致）：
   - `qa_cases.source/source_ref`
   - `qa_runs.source/legacy_suite_name/epoch`；`suite_id` 置可空
   - `(project_id, source, external_run_id)` 唯一索引
   - `qa_reports`
   - `qa_run` 权限；删除 `qa_suite` 权限
   - 第一期先不物理删除 `qa_suites`/`qa_suite_cases`，下个版本再删
4. 后端去掉 suite 路由与逻辑，新增项目级 runs 与 sync 接口。
5. 前端「新测试」只留「测试用例 / 执行记录」。
6. **「新测试」暂时不加权限**：qa 路由只要求 Keycloak 登录（项目路由组已挂认证），不校验 `qa_case`/`qa_run`；导航也不按权限隐藏。后续需要时再启用。
6. 校验 testhub 6 张表计数与接口响应不变。

### 6.2 reintest

1. 备份数据库与产物。
2. 执行 drizzle `0021`：`workspaces.team_workspace_slug`、`team_sync_outbox`、`executions.actor_sub`。
3. 先发布只读后端（移除 Personal 自动创建、封锁写入口），再清库。
4. 单事务 TRUNCATE 28 张业务表，保留 `users` 与 drizzle 迁移表。
5. 清 pgboss schema、`backend/runner/midscene_run`、`backend/agent/data`、`backend/agent/uploads`、`ARTIFACT_DIR`。
6. 启动后首登校验：无 Personal、workspace/project UUID 与 team 一致、无需重建。

### 6.3 切换顺序

team 备份 → team 归档/清空 → team 043 → team 后端 → team 前端
→ reintest 0021 → reintest 只读后端 → reintest 清库/清产物 → reintest 前端
→ pilot 单项目 → 全量 → 浏览器验收

每一步独立回滚点；team 043 为加法迁移，旧镜像可在新 schema 上启动；破坏性清理不放进 auto migration。

## 7. 浏览器验收

### 7.1 账号与地址

- team Web：`http://172.30.2.108:35147/reinplan/`
- team API：`http://172.30.2.108:35248`
- reintest Web：`http://172.30.2.108:36013`（必须该地址以匹配 Keycloak redirect URI）
- reintest API：`http://172.30.2.108:36023`
- 账号：`E2E_ADMIN_USER/E2E_ADMIN_PASSWORD`、`E2E_VIEWER_USER/E2E_VIEWER_PASSWORD`
- 密码只从环境变量读取，登录后立即 unset；不写文件、不进日志、不截图。

### 7.2 验收流（全部 browser-skill）

| ID | 账号 | 内容 |
|---|---|---|
| F-00 | — | 环境变量齐全、bsk 可用、两站可达、Keycloak redirect URI 正确 |
| F-01 | admin | 两边登录成功；reintest 团队集成卡片 `ok=true`、appCount>0 |
| F-02 | gaojinhua | 独立 incognito 登录；身份断言不是 admin |
| F-03 | 两账号 | team 与 reintest 应用/项目 UUID + 名称一一对应；gaojinhua 是受限集合 |
| F-04 | gaojinhua | 直连未授权应用/项目 URL 被拒；篡改 localStorage 不扩大范围 |
| F-05 | gaojinhua | reintest 无新建/改名/删除入口；`/projects/new` 无创建表单 |
| F-06 | admin | 项目下创建/编辑/删除环境；team 页面完全看不到环境信息 |
| F-07 | admin | 建用例/步骤 → team「新测试」60 秒内出现同一 caseKey，步骤一致，team 只读 |
| F-08 | admin | 运行 1 条用例 → 1/1 通过 → 本地 HTML 报告正确 |
| F-09 | admin | team 出现同一 run、结果/步骤一致、报告可打开、无运行/编辑按钮、无环境信息 |
| F-10 | 两账号 | team「新测试」无套件入口；testhub「测试」原样可用 |
| F-99 | admin | 删除本次用例/环境，team 90 秒内消失；证据无密码/token |

负向项目：由 admin 新建一个不添加 gaojinhua 的测试工作区/项目，验收后删除。

### 7.3 判定

- P0 flow 任一失败：整体不通过，保留现场。
- 每个页面断言同时核对 network 响应里的 `project_id/workspace_id` 与 URL/UUID，防止「200 + 空数组」假绿。
- 只读必须同时验证：UI 无按钮、API 返回 403/405、Agent 工具不可用。
- 证据目录：`/tmp/reintest-acceptance/<run-id>/`；入库前扫描 `E2E_*_PASSWORD|Bearer |Cookie:`。

## 8. 风险与前置

上线前必须完成：

1. team 认证不改；只做 JWT 透传预检（确认两个账号的 token 能被团队 API 接受）。
2. team 用户同步：确认 admin、gaojinhua 的 `sub` 在 `team.users`。
3. JWT 透传预检：用两个账号的 reintest token 调 team `/api/v1/auth/me` 与某个项目 `/qa/cases`，必须 200（或权限 403），绝不能 401。
4. reintest 删除 `ensureUser` 自动建 Personal；所有投影 upsert 使用 `ON CONFLICT`。
5. `qa_runs.suite_id NOT NULL` 与旧唯一约束处理：先置可空，再建 `(project_id, source, external_run_id)` 唯一索引，不能直接删列/删表。

已知风险：

- 全量清空 `qa_*` 会删除其他工作区的手工数据，必须备份 + 归档并留下签字。
- 用户 access token 过期后，待同步数据会停在 pending，直到该用户重新登录或发起请求。
- team 项目归档/删除后，reintest 只标记不可见/归档，不级联删除本地历史运行。
- team 迁移 `migrate.go` 按行尾分号切语句，新迁移禁止 `DO $$` 块、禁止 `CONCURRENTLY`。
- Kingbase 与 PostgreSQL 双份迁移必须逐字一致；`backend/migrations/` 只保留 SQL 与 `migrate.go`（`go:embed` 运行器），不放测试文件。

## 9. 文档索引

- `docs/team-sync/README.md`：本文件，决策、架构、映射、同步、迁移、验收总览。
- `docs/team-sync/acceptance.md`：浏览器验收逐条命令与证据规范（待补）。
- `docs/team-sync/migration-runbook.md`：备份、清库、迁移、回滚的完整步骤（待补）。
