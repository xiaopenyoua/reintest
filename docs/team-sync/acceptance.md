# 浏览器验收剧本

约束：只用 `browser-skill`（`bsk`），禁止 Playwright。验收账号密码只从环境变量读取，不写入文件、日志、截图或命令历史。

## 0. 环境与前置

```bash
set +x
: "${E2E_ADMIN_USER:?}"; : "${E2E_ADMIN_PASSWORD:?}"
: "${E2E_VIEWER_USER:?}"; : "${E2E_VIEWER_PASSWORD:?}"

TEAM_WEB=http://172.30.2.108:35147/reinplan/
TEAM_API=http://172.30.2.108:35248
RT_WEB=http://172.30.2.108:36013
RT_API=http://172.30.2.108:36023

ACC_RUN="ACC-$(date +%Y%m%d%H%M%S)"
EVID="/tmp/reintest-acceptance/$ACC_RUN"
mkdir -p "$EVID/shots"; umask 077
```

前置检查：

- `bsk doctor`、`bsk browsers` 有可用浏览器。
- team Web、reintest Web、reintest API `/health` 均可达。
- Keycloak redirect URI 分别为 `35147` 与 `36013`。
- 目标 team 项目与 reintest 项目 UUID 一致，且该用户可见。
- 目标项目在 reintest 已有 applied plan version（否则「添加测试」会 404 `no_plan`）。
- 准备一个 gaojinhua 无权限的测试工作区/项目（由 admin 新建，验收后删除）。

## 1. 验收流

### F-00 预检（不登录）

- 校验四个 `E2E_*` 变量存在，只打印变量名。
- `bsk open` 打开两边登录页，确认跳转 Keycloak 且 redirect host 正确；不截图输入框。
- 记录到 `$EVID/00-preflight.txt`。

通过：变量齐全、两站可达、redirect URI 正确。任一不满足直接阻塞。

### F-01 admin 登录两边

- team：`bsk open "$TEAM_WEB" --scope acc-admin-team --incognito`，填写用户名/密码并提交，等待「项目管理平台」与「选择应用」。
- reintest：`bsk open "$RT_WEB" --scope acc-admin-reintest --incognito`，登录，确认「Reintest」「所有项目」。
- 断言用户菜单/个人资料与 admin 一致。
- 打开 reintest `/settings`，确认「团队集成」卡片 `ok=true`、`appCount>0`。

通过：两边均以 admin 登录，身份一致，团队集成正常。不读取 token。

### F-02 gaojinhua 独立登录

- 使用全新 incognito scope：`acc-viewer-team`、`acc-viewer-reintest`。
- 重复登录，断言身份为 gaojinhua，不是 admin。
- 若出现 SSO 串号：登出两边 Keycloak 会话或换第二个浏览器 profile 重试；不得用同一会话冒充两个账号。

通过：两边均为 gaojinhua；记录其角色与应用/项目集合。

### F-03 可见性一一对应

- admin 在 team 逐个应用读取 `[data-workspace-id]`、项目 `[data-project-id]`、名称，保存 `admin-team.json`。
- admin 在 reintest `/settings` 读工作区 ID，`/projects` 逐个切换工作区读取同样的属性，保存 `admin-reintest.json`。
- `jq` 比较：应用集合（UUID+名称）完全相等；项目集合（UUID+名称）完全相等；抽查项目 UUID 与两边 URL 一致。
- gaojinhua 重复，保存 `viewer-team.json`、`viewer-reintest.json`。
- 计算 viewer 是否为 admin 的真子集；记录 `ACC_DENY_PROJECT_ID`、`ACC_DENY_WORKSPACE_SLUG`、`ACC_PROJECT_ID`。

通过：每个账号在两边一一对应；viewer 不含未授权项目；至少有一个 viewer 不可见的项目。

### F-04 未授权直连（gaojinhua）

- team：直连 `$TEAM_WEB$ACC_DENY_WORKSPACE_SLUG/projects/$ACC_DENY_PROJECT_ID/qa`，断言无权限文案且无用例/运行内容。
- team：直连 `$TEAM_WEB$ACC_DENY_WORKSPACE_SLUG/projects`，断言应用不存在/无权限。
- reintest：直连 `$RT_WEB/projects/$ACC_DENY_PROJECT_ID?page=testCases`，断言 2 秒内出现拒绝态或重定向回 `/projects`，无项目名、无用例/运行按钮。
- reintest：直连随机 UUID，同样拒绝。
- reintest：把 `localStorage['reintest:workspace']` 改为无权 UUID 后刷新，断言回退到有效工作区或拒绝。

通过：两边均拒绝；DOM 不泄露名称/数据；network 返回 403/404。

### F-05 只读边界（gaojinhua，admin 抽查）

- `/projects`：断言无「新建项目」「创建工作区」按钮；项目更多菜单无「删除项目」。
- 用户菜单 →「切换工作区」：右侧弹出面板包含搜索框；工作区列表可滚动；每项显示初始头像、名称、角色；当前工作区有勾选标记；面板与菜单中均无「新建工作区」。
- 命令面板：无「新建项目」。
- 用户菜单：有「切换工作区」，无「创建工作区」。
- 直连 `/projects/new`：2 秒内重定向或只读提示；无创建表单。
- 项目设置：无「删除项目」「危险操作」；项目名/工作区名不可编辑；「环境」页签存在。
- 顶层 `/settings`：工作区名称只读，工作区 ID 可见，无保存按钮。

通过：无任何创建/改名/删除入口；network 无对应写请求。

### F-06 环境只存本地（admin）

- reintest 项目设置 → 环境 → 新建：
  - `ENV_RUN`：名称 `$ACC_RUN-run`，URL `http://172.30.2.108:36023/health`，变量 `ACC_RUN=$ACC_RUN`，无账号。
  - `ENV_ACC`：名称 `$ACC_RUN-acc`，同 URL，变量 `ACC_ENV=acceptance`，用户名 `acc-user-$ACC_RUN`，密码用内存变量 fill，保存后不截图输入框。
- 编辑 `ENV_ACC` 的变量与 URL，保存并重新打开确认持久化。
- 删除 `ENV_ACC`，断言行消失。
- team 打开同一项目「新测试」，用 `bsk get-html` + grep 断言环境名、URL、变量、用户名、密码末四位匹配数为 0。

通过：环境 CRUD 正常；team 完全不可见环境信息。

### F-07 用例镜像（admin）

- reintest `?page=testCases` →「添加测试」→「新建测试用例」：
  - 标题 `$ACC_RUN 健康检查`，优先级 Medium。
  - 步骤 1（操作）：打开 `${BASE_URL}`（`$ACC_RUN`）。
  - 步骤 2（断言）：页面正文包含 ok（`$ACC_RUN`）。
- 保存，记录 `CASE_KEY`；network `POST /test-cases` 201 且 `caseKey=CASE_KEY`。
- 打开详情，修改标题为 `...-v2`、断言描述为 `页面正文包含 "ok":true`，保存并刷新确认持久化。
- team 打开同一项目「新测试」，60 秒内出现 `data-case-id=CASE_KEY`，标题/步骤一致；刷新不重复。
- 断言 team 页面无「新建用例」「保存」「删除」「运行」「执行」「添加步骤」「删除步骤」。

通过：两边内容一致；team 只读；无重复。

### F-08 本地运行（admin）

- 选择 `ENV_RUN`，在用例详情点击「运行此用例」；记录 `EXEC_ID`。
- 打开运行页，每 10-15 秒 `bsk sync`，最多 10 分钟，等待终态。
- 断言：总数 1、通过 1、失败 0、通过率 100%；用例状态「通过」；两个步骤均 passed。
- 打开「查看报告」，断言正文含 `Reintest run report`、`CASE_KEY`、`1 tests`、`100% pass rate`。

通过：1/1 通过；报告正确。10 分钟未终态即失败。

### F-09 team 运行与报告（admin）

- team 打开同一项目「新测试」→「执行记录」，每 10 秒刷新，最多 90 秒，等待 `data-external-run-id=$EXEC_ID`。
- 断言：用例 `CASE_KEY`、状态通过、总数 1、通过 1、失败 0；详情步骤与 F-07 一致且 passed。
- 用 `bsk get-html` grep 断言环境信息匹配数为 0。
- 点击 `data-testid=qa-report-link`，断言报告正文含 `Reintest run report`、`CASE_KEY`、`1 tests`、`100% pass rate`、`Passed`。
- 断言全页无「新建用例」「保存」「删除」「运行」「执行」「重跑」「添加步骤」「删除步骤」。

通过：90 秒内同步；状态/步骤/报告一致；team 只读；无环境信息。

### F-10 无套件 + testhub 不变

- team「新测试」导航只含「测试用例」「执行记录」；无「测试套件」。
- 直连 `/qa/suites`：重定向或功能不存在。
- 打开同项目「测试」(testhub)：页签与列表正常，无 500。
- gaojinhua 重复 1-2。

通过：无套件入口；testhub 不受影响。

### F-99 清理与证据

- 删除 `CASE_KEY` 用例；90 秒内 team 刷新后不可见。
- 删除 `ENV_RUN`（及残留 `ENV_ACC`）。
- team 再次 grep 环境信息，匹配数为 0。
- 扫描证据目录：
  ```bash
  grep -R -i -E 'E2E_.*PASSWORD|Bearer |password=|Cookie:' "$EVID" || true
  ```
  有命中则删除该证据并判验收失败。
- `bsk close` 所有 scope；结论中声明可能残留的运行/报告记录及保留策略。

## 2. 判定与证据

- P0：F-00~F-09、F-10 的只读断言、F-99。任一失败即整体不通过。
- P1：可选性/展示类断言。
- 每个页面断言必须伴随 network 证据（`project_id/workspace_id` 与 URL/UUID 一致）。
- 禁止仅凭「按钮消失」或「页面 0 条」判定通过。
- 证据目录结构：
  ```
  $EVID/
    shots/*.png
    admin-team.json, admin-reintest.json, viewer-team.json, viewer-reintest.json
    0x-*.txt
    secret-scan.txt
  ```
