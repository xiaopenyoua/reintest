# CI 集成与脚本调用：触发运行、轮询与判定

> 用 API 密钥在 CI 或脚本里触发 Reintest 运行、轮询终态并按用例结果决定退出码；本页给出可复制的配方、错误码与限制。

**适用**：负责把 Reintest 接入 CI 流水线或编写外部脚本的实施同学；需要先在「设置 → API 密钥」创建密钥并了解权限范围，见 [API 密钥](../admin/api-keys.md)。

## 这一页回答什么

Reintest 提供与网页端相同的受保护 REST 接口：用 `X-API-Key` 请求头触发用例或测试列表运行，轮询运行状态，读取每条用例结果，也可以对失败运行提交修复请求。平台没有 Webhook 回调、GitHub App 或 JUnit/XML 导出，因此 CI 需要自行完成「触发 → 轮询 → 判定」三步。

本页回答：如何拿到 `workspaceId`、`projectId` 与 `caseKey`；怎样写一个最小可用的触发与轮询脚本；如何运行测试列表、提交失败修复；常见状态码与错误怎么处理；以及超时、重试与能力边界。

> **注意**：API 密钥以创建者身份工作，权限等同创建者在该工作区的角色。建议用最小权限的成员账号创建密钥，按用途拆分并定期轮换；不要把密钥写进仓库、日志或构建产物。

<figure>
  <img src="../assets/screenshots/settings-api-keys.webp" alt="设置 → API 密钥" loading="lazy" />
  <figcaption><strong>图：</strong>「设置 → API 密钥」：创建、查看最近使用并吊销工作区 API 密钥；密钥只在创建时一次性展示。</figcaption>
</figure>

## 先拿到三个值

调用时把密钥放进 `X-API-Key` 请求头。用变量 `REINTEST_API_BASE` 表示 API 地址前缀（例如 `https://your-reintest.example.com/api`，请按实际部署替换），用 `$REINTEST_API_KEY` 表示密钥。

| 变量 | 从哪里获取 | 说明 |
|---|---|---|
| `WORKSPACE_ID` | 工作区设置「常规」页的「工作区 ID」，或页面地址 `/{workspaceId}/…` 的前缀 | 必须是密钥所属工作区，否则返回 403 |
| `PROJECT_ID` | 项目页地址 `/{workspaceId}/projects/{projectId}`，或 `GET /v1/projects?workspaceId={WORKSPACE_ID}` 返回数组里的 `id` | 用例与运行都属于项目 |
| `CASE_KEYS` / `LIST_ID` | 「测试用例」列表的 `ID` 列（`caseKey`），或 `GET /v1/projects/{PROJECT_ID}/test-cases`；测试列表使用页面地址 `/{workspaceId}/test-lists/{listId}` 或 `GET /v1/test-lists?workspaceId={WORKSPACE_ID}` | 测试列表条目 `itemIds` 可从 `GET /v1/test-lists/{LIST_ID}` 的 `items[].id` 获取 |

```bash
export REINTEST_API_BASE="https://your-reintest.example.com/api"
export REINTEST_API_KEY="rnt_你的密钥"
export WORKSPACE_ID="你的工作区 ID"
export PROJECT_ID="你的项目 ID"

# 确认项目：返回项目数组，元素含 id、name 等
curl -s "$REINTEST_API_BASE/v1/projects?workspaceId=$WORKSPACE_ID" \
  -H "X-API-Key: $REINTEST_API_KEY" | jq -r '.[] | [.id, .name] | @tsv'

# 查看当前已应用计划的用例 key（返回 {cases:[{caseKey,title,...}], lastRunAt}）
curl -s "$REINTEST_API_BASE/v1/projects/$PROJECT_ID/test-cases" \
  -H "X-API-Key: $REINTEST_API_KEY" | jq -r '.cases[] | [.caseKey, .title] | @tsv'
```

## 触发并轮询的最小 CI 配方

下面的脚本触发一次指定用例的运行，轮询到终态后逐条打印结果：只有运行状态为 `completed` 且每条用例都是 `passed` 才以退出码 `0` 结束，否则以 `1` 退出（参数或请求错误为 `2`）。

```bash
#!/usr/bin/env bash
set -euo pipefail

: "${REINTEST_API_BASE:?}" "${REINTEST_API_KEY:?}" "${PROJECT_ID:?}"
: "${CASE_KEYS_JSON:?}"          # 例如 '["HOME-LOGIN","CHECKOUT-01"]'
POLL_INTERVAL="${POLL_INTERVAL:-15}"
POLL_TIMEOUT="${POLL_TIMEOUT:-2700}"   # 秒；按用例数与并行组数调大
# 单环境项目保持为空即可省略 environmentName；多环境项目填与项目环境名完全一致的值
ENVIRONMENT_NAME="${ENVIRONMENT_NAME:-}"

BODY=$(jq -cn --argjson keys "$CASE_KEYS_JSON" --arg env "$ENVIRONMENT_NAME" \
  '{caseKeys: $keys} + (if $env != "" then {environmentName: $env} else {} end)')
RUN=$(curl -sS -X POST "$REINTEST_API_BASE/v1/projects/$PROJECT_ID/test-cases/run" \
  -H "X-API-Key: $REINTEST_API_KEY" \
  -H "Content-Type: application/json" \
  -d "$BODY")
EXECUTION_ID=$(printf '%s' "$RUN" | jq -r '.execution.executionId // empty')
if [ -z "$EXECUTION_ID" ]; then
  echo "触发运行失败: $RUN" >&2
  exit 2
fi
echo "executionId=$EXECUTION_ID"

deadline=$(( $(date +%s) + POLL_TIMEOUT ))
while :; do
  DATA=$(curl -sS "$REINTEST_API_BASE/v1/executions/$EXECUTION_ID" \
    -H "X-API-Key: $REINTEST_API_KEY")
  STATUS=$(printf '%s' "$DATA" | jq -r '.execution.status')
  case "$STATUS" in
    completed|failed|cancelled) break ;;
    dispatching|running) ;;
    *) echo "未知状态: $STATUS; 响应: $DATA" >&2; exit 2 ;;
  esac
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "等待超时，运行仍为 $STATUS（$EXECUTION_ID）" >&2
    exit 2
  fi
  sleep "$POLL_INTERVAL"
done

printf '%s' "$DATA" | jq -r '.cases[] | [.caseKey, .status, (.failureSignature // "")] | @tsv'
NOT_PASSED=$(printf '%s' "$DATA" | jq '[.cases[] | select(.status != "passed")] | length')
if [ "$STATUS" = "completed" ] && [ "$NOT_PASSED" -eq 0 ]; then
  echo "全部通过"
  exit 0
fi
echo "未全部通过: status=$STATUS not_passed=$NOT_PASSED" >&2
exit 1
```

> **注意**：运行状态为 `completed` 只表示没有 `failed` 用例，`skipped`/阻塞的用例不会让运行变成 `failed`；CI 若要求全部通过，必须像脚本一样检查每条 `cases[].status`。状态为 `dispatching`（调度中）或 `running`（运行中）时继续轮询。

轮询建议：

- 单条用例最长约 40 分钟，同一运行可能有多个串行调度组；`POLL_TIMEOUT` 要按「用例数 ÷ 并行组数 × 单用例耗时」留足余量，并与 CI 任务自身的超时配合。
- 轮询间隔建议 10–30 秒；单次查询失败可退避重试同一 `GET`，避免在网络抖动时重复 `POST` 触发多次运行。
- 每次调用 `POST .../test-cases/run` 都会创建一次新运行；收到 `executionId` 后以轮询结果为准。
- 多环境项目必须指定 `environmentName`（与项目里的环境名称完全一致）或 `environmentId`，否则返回 400 `environment_required`；单环境项目可省略。

## 运行测试列表与提交失败修复

```bash
# 查看测试列表及其条目（返回含 items:[{id, projectId, caseKey, title, ...}]）
curl -s "$REINTEST_API_BASE/v1/test-lists/$LIST_ID" \
  -H "X-API-Key: $REINTEST_API_KEY" | jq -r '.items[] | [.id, .projectId, .caseKey] | @tsv'

# 运行测试列表的全部条目；只跑部分条目时改成 {"itemIds":["…"]}
curl -sS -X POST "$REINTEST_API_BASE/v1/test-lists/$LIST_ID/run" \
  -H "X-API-Key: $REINTEST_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{}'
# 响应 202：
# {"executions":[{"projectId":"…","executionId":"…","cases":3,"environmentId":"…","environmentName":"…"}],"warning":null}
# 按项目拆分返回多个 executionId，需分别轮询各自的 /v1/executions/{executionId}

# 对某个运行提交失败修复（可带 caseKeys 只选中部分失败用例）
curl -sS -X POST "$REINTEST_API_BASE/v1/executions/$EXECUTION_ID/heal" \
  -H "X-API-Key: $REINTEST_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"caseKeys":["CHECKOUT-01"]}'
# 响应 202：{"status":"queued","sessionId":"…","caseKeys":["CHECKOUT-01"]}
# 已有修复进行中：202 {"status":"in_progress","sessionId":"…","caseKeys":[]}
# 没有失败用例：409 {"error":"no_failed_cases"}
```

修复是异步流程，提交成功后需到修复会话或 `GET /v1/executions/{executionId}` 的 `heals` 与用例结果中查看后续状态；当前没有面向 CI 的「等待修复完成并回写通过」接口。

## 响应、状态码与错误

| 场景 | 状态码与 `error` | 处理建议 |
|---|---|---|
| 触发用例运行成功 | 202，返回 `execution.executionId` | 保存 `executionId` 并轮询 |
| 触发测试列表运行成功 | 202，返回 `executions` 数组 | 逐个轮询 `executionId` |
| `caseKeys` 为空 / 全部用例都不在当前已应用计划中 | 400 `no_cases` 或 `no_matching_cases` | 核对项目当前已应用计划与 `caseKey`；部分用例不存在时其余用例仍会运行，`warning` 中会列出 `missing_cases:…` |
| 多环境项目未指定环境 | 400 `environment_required` | 传 `environmentName`（与项目环境名完全一致）或 `environmentId` |
| 环境或计划版本找不到 | 404 `environment_not_found` / `plan_version_not_found` | 核对环境名与项目计划状态 |
| 测试列表为空 / 未选中条目 | 400 `empty_list` / `empty_selection` | 先为列表添加用例或传有效 `itemIds` |
| 修复没有失败用例 | 409 `no_failed_cases` | 该运行没有失败用例；检查是否应针对其他运行或用例 |
| 密钥缺失、错误、已吊销或过期 | 401（如 `invalid_api_key`） | 到「设置 → API 密钥」核对状态并重新创建 |
| 只读角色或跨工作区访问 | 403 `forbidden` | 确认密钥所有者的角色与 `workspaceId` 都属于该工作区 |
| 资源不存在或无权访问 | 404 `not_found` | 核对 `PROJECT_ID`、`LIST_ID`、`EXECUTION_ID` 是否属于当前工作区 |

## 常用接口一览

以下均为常用入口示例，不是完整接口清单；完整路由以部署的 API 为准。

| 用途 | 方法与路径 | 说明 |
|---|---|---|
| 列出项目 | `GET /v1/projects?workspaceId={工作区 ID}` | 返回项目数组，含 `id`、`name`、`caseCount`、最新结果等 |
| 查看用例 | `GET /v1/projects/{projectId}/test-cases` | 返回当前已应用版本（尚无时最新版本）的 `cases` 与 `lastRunAt` |
| 运行用例 | `POST /v1/projects/{projectId}/test-cases/run` | 请求体 `{"caseKeys":["…"]}`，可选 `environmentName` 或 `environmentId`；返回 202 与 `execution.executionId` |
| 运行测试列表 | `POST /v1/test-lists/{listId}/run` | 请求体可带 `{"itemIds":["…"]}` 只运行部分条目；返回 202 与 `executions` 数组 |
| 查看测试列表 | `GET /v1/test-lists/{listId}` | 返回列表、项目固定环境与 `items`（含条目 `id` 与 `caseKey`） |
| 查看运行列表 | `GET /v1/projects/{projectId}/executions?limit=50&offset=0` | 返回最近运行数组（最多 200 条），含 `status`、`passed`、`failed` 等 |
| 查询运行 | `GET /v1/executions/{executionId}` | 返回 `execution`（含 `status`）、`project`、`cases`、`artifacts`、`heals` |
| 提交修复 | `POST /v1/executions/{executionId}/heal` | 请求体可带 `{"caseKeys":["…"]}` 指定失败用例；没有失败用例返回 409 `no_failed_cases`，已有修复进行中返回 202 `in_progress` |

在 CI 中轮询时，等待 `.execution.status` 变为 `completed`、`failed` 或 `cancelled` 即表示运行结束：`completed` 表示全部用例结束且没有失败用例，只要有用例失败运行状态通常为 `failed`。中间态为 `dispatching`（调度中）和 `running`（运行中）。

## 限制与注意事项

> **限制**：API 密钥只用于调用 REST 接口。当前没有 Webhook 回调、PR 检查或 GitHub 集成，也没有 JUnit/XML 导出和取消正在运行的接口；CI 需要自行轮询结果。

- 运行状态、用例结果与失败分类的含义见 [测试如何执行：运行时浏览器 Agent](../core/web/execution-runtime.md)；`completed` 不代表所有用例都 `passed`。
- 测试列表按项目拆分为多次运行，并按列表为各项目固定环境解析环境；未固定环境的多环境项目会被跳过，不会产生对应运行，详见 [测试列表详情：用例管理、运行与结果](test-list-detail.md)。
- 当前没有队列或运行管理 API，也没有自定义并发；实际并发取决于部署配置。
- 需要定时执行时，可在页面上用测试排期定时运行测试列表并配置站内收件人，见 [测试排期](test-schedules.md)。
- 修复与失败分析需要人工确认应用，不适合期待「调用后自动改写为通过」的 CI 门禁。

## 常见问题

### 为什么 CI 里运行状态是 `completed`，却有用例没有通过？

`completed` 只表示全部用例已结束且没有 `failed`；`skipped`/阻塞的用例不会让运行变成 `failed`。请检查 `cases[].status`，按上文的退出码逻辑把非 `passed` 视为失败。

### 触发运行返回 400 `environment_required` 怎么办？

项目有多个环境时必须显式指定环境：在请求体里传 `environmentName`（与项目环境名完全一致）或 `environmentId`。测试列表运行不接收环境参数，需要先在列表里为该项目固定环境。

### 提交修复后可以直接等它变成通过吗？

不能。修复会进入修复会话，由 Agent 分析并提交修改提案；应用与验证运行需要你在界面确认后才会推进。CI 适合触发运行、轮询结果和提交修复请求，不适合等待修复自动通过。

### 为什么用同一个 `X-API-Key` 调用返回 403？

密钥权限等同创建者在该工作区的角色：`viewer` 无法触发运行或写操作；`workspaceId` 或资源必须属于密钥所在工作区。核对密钥所有者角色与工作区后重试，见 [角色、权限与可见范围](../concepts/permissions-and-visibility.md)。

## 下一步

- [API 密钥](../admin/api-keys.md)：创建、一次性展示、吊销、上限与 `X-API-Key` 用法。
- [测试如何执行：运行时浏览器 Agent](../core/web/execution-runtime.md)：理解运行状态、用例结果与失败判定。
- [测试运行与运行详情：运行列表、列表视图与报告](../core/web/runs-and-views.md)：了解 `executionId` 在网页端对应的运行详情与报告。
- [测试排期](test-schedules.md)：不写脚本时用排期定时运行测试列表。
