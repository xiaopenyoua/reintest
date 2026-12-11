# 迁移与清库 Runbook

约束：破坏性操作必须在维护窗口执行；每一步先备份、再执行、后校验；任一步失败按对应回滚点停止，不在脏状态上重试。

## 0. 基线

- team：33 个 SQL 迁移，`migrations/` 与 `migrations-kingbase/` 双份；新增 `043` 后为 34。
- reintest：29 张表，保留 `users` 与 `drizzle.__drizzle_migrations` 后，清空 28 张业务表。
- team `qa_*`：7 张表，全量清空并归档。
- team `testhub`：`test_cases/test_plans/test_plan_cases/test_runs/test_case_results/test_reports` 一行不动。

## 1. 前置检查（先于迁移）

1. team 认证中间件、超管来源、权限中间件保持原样，不改。
2. 确认 admin、gaojinhua 的 Keycloak `sub` 存在于 `team.users`。
3. JWT 透传预检（见第 2 节）。
4. 「新测试」暂时不加权限：qa 路由只要求 Keycloak 登录，不校验 `qa_case`/`qa_run`。

## 2. S0 基线与 JWT 预检

```bash
set +x
: "${E2E_ADMIN_USER:?}"; : "${E2E_ADMIN_PASSWORD:?}"
: "${E2E_VIEWER_USER:?}"; : "${E2E_VIEWER_PASSWORD:?}"

KC=http://192.168.81.104:30617/auth
TEAM_API=http://172.30.2.108:35248

TOKEN=$(curl -fsS -X POST "$KC/realms/project/protocol/openid-connect/token" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode grant_type=password \
  --data-urlencode client_id=reintest \
  --data-urlencode "username=$E2E_ADMIN_USER" \
  --data-urlencode "password=$E2E_ADMIN_PASSWORD" | jq -r .access_token)

# 只解码元数据，不打印 token
python3 - "$TOKEN" <<'PY'
import base64,json,sys
p=sys.argv[1].split('.')[1]; p+='='*(-len(p)%4)
c=json.loads(base64.urlsafe_b64decode(p))
print({k:c.get(k) for k in ('iss','azp','aud','sub','exp','preferred_username','is_super_admin')})
PY

curl -s -o /tmp/team_me.json -w '%{http_code}\n' \
  -H "Authorization: Bearer $TOKEN" "$TEAM_API/api/v1/auth/me"
```

判定：

- token `azp=reintest`、`iss` 含 `/realms/project`。
- `/auth/me` 200 且 `data.id == sub`。
- 项目级接口带 `X-Workspace-Slug` 返回 200 或 403，**绝不能 401**。
- 若 401：核对 team 的 `KEYCLOAK_URL/REALM` 与 certs 可达；不改认证决策。
- 若 500 `AUTH_ERROR`：team users 缺该 sub，先同步用户。

同时记录：

- 两边 `schema_migrations` / drizzle 版本。
- team `qa_*` 7 张表逐表 count。
- team `test_*` 6 张表逐表 count + 校验和。
- reintest 28 张表逐表 count、`users` count。
- `SELECT project_id, external_run_id, count(*) ... HAVING count(*)>1`（未来唯一键冲突）。

## 3. S1 备份与恢复演练

team：

```bash
pg_dump --format=custom --no-owner --no-privileges \
  --file=/backup/team_pre_043_$(date +%Y%m%d%H%M).dump "$TEAM_PGURL"
pg_dump --format=custom --no-owner --no-privileges \
  --table='public.qa_*' --file=/backup/team_qa_$(date +%Y%m%d%H%M).dump "$TEAM_PGURL"
pg_restore --list /backup/team_pre_043_*.dump | head
sha256sum /backup/team_*.dump
```

reintest：

```bash
pg_dump --format=custom --no-owner --no-privileges \
  --file=/backup/reintest_pre_reset_$(date +%Y%m%d%H%M).dump "$RT_PGURL"
tar czf /backup/reintest_artifacts_$(date +%Y%m%d%H%M).tgz \
  backend/runner/midscene_run backend/agent/data backend/agent/uploads
```

通过：备份可列出、可在 scratch 恢复、计数与基线一致。未演练不得进入删除。

## 4. S2 team 全量归档并清空 qa_*

维护窗口内把 team backend 缩容到 0。

```sql
CREATE SCHEMA IF NOT EXISTS qa_archive_20261211;
CREATE TABLE qa_archive_20261211.qa_cases AS TABLE public.qa_cases;
CREATE TABLE qa_archive_20261211.qa_case_steps AS TABLE public.qa_case_steps;
CREATE TABLE qa_archive_20261211.qa_suites AS TABLE public.qa_suites;
CREATE TABLE qa_archive_20261211.qa_suite_cases AS TABLE public.qa_suite_cases;
CREATE TABLE qa_archive_20261211.qa_runs AS TABLE public.qa_runs;
CREATE TABLE qa_archive_20261211.qa_run_results AS TABLE public.qa_run_results;
CREATE TABLE qa_archive_20261211.qa_run_steps AS TABLE public.qa_run_steps;

TRUNCATE TABLE public.qa_run_steps, public.qa_run_results, public.qa_runs,
  public.qa_suite_cases, public.qa_suites, public.qa_case_steps, public.qa_cases
  RESTART IDENTITY CASCADE;
```

通过：归档表 count 与基线逐表相等；`qa_*` 全为 0；`test_*` 计数/校验和不变；`schema_migrations` 未变。

回滚：从 `team_qa_*.dump` 或 `qa_archive_20261211` 恢复。

## 5. S3 team 043 迁移

新增 `migrations/043_qa_project_runs.sql` 与 `migrations-kingbase/043_qa_project_runs.sql`，内容逐字一致；两个目录的 SQL 文件集合必须相同。

要求：

- 只做加法：`qa_cases.source/source_ref`、`qa_runs.source/legacy_suite_name/epoch`、`qa_runs.suite_id` 置可空、`(project_id, source, external_run_id)` 唯一、`qa_reports`；删除 `qa_suite` 权限；**不新增 qa_run 权限校验**。
- 第一期不物理删除 `qa_suites/qa_suite_cases`。
- 禁止 `DO $$`、`CONCURRENTLY`、`test_*` 表名；不使用字符串内分号。
- 先在 scratch 的现有库快照执行两次，第二次无副作用。

校验：

```sql
SELECT version FROM schema_migrations WHERE version LIKE '043%';
SELECT column_name FROM information_schema.columns
 WHERE table_name='qa_runs' AND column_name IN ('suite_id','source','epoch');
SELECT indexname FROM pg_indexes WHERE tablename='qa_runs';
SELECT to_regclass('public.qa_reports');
SELECT count(*) FROM permissions WHERE resource='qa_suite'; -- 0
```

回滚：scale 0 → 恢复 S1 team dump → 部署旧镜像 → 启动（不要先启动新镜像，否则 auto-migrate 再跑 043）。

## 6. S4 team 后端与前端

- 后端：删除 suite 路由/服务；新增 `GET /qa/runs`、`GET /qa/runs/:run_uuid`、`GET /qa/runs/:run_uuid/report`；新增 `/qa/sync/cases`、`/qa/sync/runs/:external_run_id`、`.../results`、`.../report`；固定 `source=reintest`。
- 前端：`/qa` 只留「测试用例 / 执行记录」；`/qa/suites` 重定向；报告链接 `data-testid=qa-report-link`；无新建/编辑/删除/运行按钮。
- 冒烟：testhub `/testing` 前后计数与页面不变。

## 7. S5 reintest schema 0021

- `workspaces.team_workspace_slug`
- `projects.team_state/team_present/team_synced_at`
- `executions.actor_sub`
- `team_sync_outbox`（payload/status/attempts/next_attempt_at/last_error）
- `pnpm --filter @reintest/db generate` 只生成 0021；`migrate` 成功。

## 8. S6 reintest 只读停写

- 环境变量 `REINTEST_READ_ONLY=1`：除 GET/HEAD 与 `/health` 外返回 503 `read_only`。
- 停止 runner、agent。
- 校验：`POST /v1/projects` 503；`GET /v1/projects` 200；无应用写连接。

## 9. S7 reintest 清库与产物

```sql
BEGIN;
TRUNCATE TABLE
  memberships, secrets, repo_connections, repo_snapshots, environments,
  agent_sessions, agents, session_events, pending_actions, tool_attempts,
  idempotency_keys, plans, plan_versions, test_cases, test_case_steps,
  executions, execution_case_results, result_steps, execution_touches,
  artifacts, audit_events, test_lists, test_list_items,
  test_list_project_environments, schedules, api_keys, workspaces, projects
  RESTART IDENTITY CASCADE;
COMMIT;
DROP SCHEMA IF EXISTS pgboss CASCADE;
```

清产物：`backend/runner/midscene_run`、`backend/agent/data`、`backend/agent/uploads`、`ARTIFACT_DIR`、`SESSION_DIR`。

通过：28 表 count=0；`users` 与 drizzle 迁移表保留；pgboss 不存在；磁盘无旧产物。

## 10. S8 启动与首登

1. 移除 `REINTEST_READ_ONLY`，启动 API、runner、agent（pg-boss 自动重建）。
2. admin 登录一次。
3. 校验：
   - `SELECT count(*) FROM workspaces WHERE name='Personal'` = 0。
   - `workspaces.id/projects.id` 与 team UUID 逐条相等。
   - `team_workspace_slug` 非空。
   - `/v1/me` 与 team `GET /api/v1/workspace` 集合一致。
   - 二次登录不新增行。

回滚：恢复 S1 reintest dump + 产物 tar；回滚镜像。

## 11. S9 pilot 同步与对账

单项目：

- 建环境（只本地）。
- 建/改用例 → team `qa_cases` 出现。
- 跑一条 → team `qa_runs/qa_run_results/qa_run_steps` 出现。
- 报告 → `qa_reports` 可打开。
- 重放同一事件两次 → 行数不变。

对账 SQL：

```sql
-- team
SELECT count(*) FROM qa_cases WHERE project_id=:pid AND source='reintest' AND deleted_at IS NULL;
SELECT count(*) FROM qa_runs WHERE project_id=:pid AND source='reintest';
SELECT count(*) FROM qa_run_results rr JOIN qa_runs r ON r.id=rr.run_id
 WHERE r.project_id=:pid AND r.source='reintest';
SELECT count(*) FROM qa_run_steps rs JOIN qa_runs r ON r.id=rs.run_id
 WHERE r.project_id=:pid AND r.source='reintest';
SELECT count(*) FROM qa_reports p JOIN qa_runs r ON r.id=p.run_id
 WHERE r.project_id=:pid AND r.source='reintest';

-- reintest（仅 active applied plan version）
SELECT count(*) FROM test_cases tc
 JOIN plan_versions pv ON pv.id=tc.plan_version_id
 JOIN plans p ON p.id=pv.plan_id
 WHERE p.project_id=:pid AND pv.version=p.active_version AND pv.status='applied';
SELECT count(*) FROM executions WHERE project_id=:pid;
SELECT count(*) FROM execution_case_results ecr JOIN executions e ON e.id=ecr.execution_id
 WHERE e.project_id=:pid;
SELECT count(*) FROM result_steps rs JOIN execution_case_results ecr ON ecr.id=rs.case_result_id
 JOIN executions e ON e.id=ecr.execution_id WHERE e.project_id=:pid;
SELECT count(*) FROM artifacts a JOIN executions e ON e.id=a.execution_id
 WHERE e.project_id=:pid AND a.kind='report';
```

通过：计数差为 0（未完成运行除外并列出）；抽样 caseKey / external_run_id / 状态 / 报告 sha256 一致；无孤儿/重复。

## 12. S10 全量开启

- 关闭 pilot 白名单，全量执行。
- 监控：`team_sync_outbox` 的 pending 数、最老 pending 年龄、dead 数、401/403 计数。
- pending 最老 >5 分钟或 dead>0 时告警。

## 13. S11 浏览器验收

按 `docs/team-sync/acceptance.md` 执行 F-00~F-99。任一 P0 失败：停止全量，保留现场，按失败类别回滚。

## 14. 回滚总表

| 阶段 | 回滚动作 |
|---|---|
| team 043 后 | scale 0 → 恢复 S1 dump → 旧镜像 → 启动 |
| team 前端 | 回滚上一构建；后端可保留新版 |
| reintest 0021 | 恢复 S1 dump；或在无数据时删除新增列/表 |
| reintest 清库 | 恢复 DB dump + 产物 tar |
| 同步异常 | 关闭同步开关/暂停 dispatch；保留 outbox；不删本地数据 |
| 验收失败 | 保留证据；按失败类别回滚；修好后从 S0 重跑 |
