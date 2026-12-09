# 竞品对齐 TODO（2026-12-08 第十轮后）

判定标准：在竞品与本项目里做同一操作，得到一致的体验（页面结构、交互路径、文案语义），UI 一致。

明确不复刻：计费与支付、可观测性、CLI/MCP/API 测试形态（Alpha 仅 Web）、非 Gitea 的代码仓、邀请成员。

## A. 账号与工作区

| 功能 | 竞品 | 本项目 | 状态 |
| --- | --- | --- | --- |
| 登录 / 登出（Keycloak） | ✅ | ✅ | 一致 |
| 左下角用户面板 | 工作区/动态/资料/外观/登出 | 同 | 一致（邀请、套餐、Cookie 按要求移除） |
| 切换工作区 | 子菜单列出工作区 | ✅ 子菜单，切换后项目重载并持久化 | 一致 |
| 创建工作区 | 弹窗输入名称 | ✅ | 一致 |
| 工作区动态 | 独立页面 | ✅ `/activity` 真实聚合 | 一致（缺分页/筛选） |
| 个人资料 | 自带页面 | ✅ `/profile` 自绘 | 一致（无编辑能力） |
| 外观 | Light/Dark | ✅ 浅色/深色 | 一致（竞品可能还有 System） |
| 成员 | 列表 + 邀请 + 角色 | ✅ 只读列表 | 部分（无邀请/角色修改，按用户要求） |

## B. 首页 / 开始使用

| 功能 | 状态 |
| --- | --- |
| 欢迎横幅 + 进度 | ✅ |
| 最近项目表 | ✅ |
| 我的测试列表卡 | ✅（现在读真实数量） |
| 最近排期卡 | ✅（现在读真实数量） |
| 最近更新 | ✅ 静态发布说明 |
| 开始使用 4 任务 + 完成度 | ✅（团队任务以成员数计算） |
| Guide options 菜单 | ❌ |

## C. 项目与会话

| 功能 | 状态 |
| --- | --- |
| 所有项目（搜索/筛选/排序/tab/分页） | ✅ |
| 新建项目（会话优先 + 草稿） | ✅ |
| 项目页 Setup / Exploration / Plan | ✅ |
| 面板页签（Sources / Test Runs / Run） | ✅ 单行 tab + 多页并存 + sessionStorage 持久化 |
| 对话提问卡（多题、自动跳题、Back/Submit） | ✅ |
| 对话步骤分组 / 展开工具返回 / 实时进度行 | ✅ |
| 计划提案卡与只读计划面板 | ✅ |
| 停止生成（Stop / Esc to stop） | ❌ |
| 附件上传 | ✅ 文档上传（`POST /v1/uploads`，Agent 可读路径） |
| `/` 命令菜单 | ❌ |
| token / credits 计数 | ❌（无计费） |

## D. 项目内页面

| 功能 | 状态 |
| --- | --- |
| Test Cases 独立页（按用例集分组、状态、筛选） | ❌ 目前跳到计划面板 |
| Test Runs（列表/详情/Map/Re-Run/让 Agent 看/报告） | ✅ |
| Run 详情 List/Map 双视图 | ✅ |
| Run 详情 Edit tests / More Options | ❌ |
| Insights 独立页 | ❌ |
| 项目级 Activity Log | ❌ |
| 分享（复制链接） | ✅（无权限/协作模型） |
| 项目设置（常规/环境/运行行为/测试文件/通知） | ✅ 面板页 |

## E. 测试列表 / 测试排期

| 功能 | 状态 |
| --- | --- |
| 测试列表：列表页/新建/删除/排序/状态筛选/行内运行与添加测试 | ✅ 真实表 `test_lists` |
| 测试列表详情：按项目分组的用例表 + 添加测试 + 全部运行 | ✅ |
| 从上次运行创建列表 | ❌ |
| 列表内选择部分用例运行 | ❌（当前全部运行） |
| 排期：列表/空态/新建/暂停/立即运行/时区/运行历史 | ✅ 真实表 `schedules` |
| 排期 ticker（每分钟扫描到期排期并派发执行） | ✅ pg-boss `schedule.tick` |
| 排期运行历史 | ✅ 每 20 条运行记录，可跳转 |
| 时区与 DST 处理 | ✅ `schedules.timezone`，Intl 换算 |

## F. 设置

| 功能 | 状态 |
| --- | --- |
| General（重命名/ID/角色） | ✅ |
| Members | ✅ 只读 |
| Plan | ✅ 诚实的自托管套餐页（无支付） |
| Usage | ✅ 项目/会话/运行/用例/结果计数（无 credits） |
| Integrations | ✅ Gitea；GitHub/Slack/Jira/Linear 未做（范围外） |
| API Keys | ✅ 创建（一次性展示，最多 2 把活跃）/列表/吊销；`X-API-Key` 鉴权；角色可见范围 |

## G. 跨页面交互与通知

| 功能 | 状态 |
| --- | --- |
| 全局 toast | ✅（应用计划、未开放提示） |
| 运行完成通知 | ✅ 全局轮询 + 右上角提醒（含失败样式） |
| 侧栏项目搜索 | ✅ 命令面板（项目建议 + 所有项目 + 新建项目） |

## 优先 TODO

1. **项目内 Test Cases 页**（P0）：竞品有独立页，按用例集分组、状态徽标、筛选、可勾选运行。
2. **Insights 页**（P0）：通过率趋势、失败 Top、最近运行。
3. **对话 Stop / 附件 / 命令菜单**（P0）：会话交互缺口最明显。
4. **项目级 Activity Log**（P1）。
5. **测试列表：从上次运行创建 / 选部分用例运行**（P1）。
6. **排期运行历史与通过率**（P1）。
7. **Run 详情 Edit tests / More Options**（P2）。
8. **通知中心与运行完成提醒**（P2）。
9. **细节 UI 对齐**（P2）：按钮文案、空态、图标、间距逐页比对。

## 本轮（第 10 轮）已完成的差距修补

- 测试列表：真实表、列表/详情/添加用例/全部运行；「从上次运行创建列表」提示与接口。
- 测试排期：真实表、创建弹窗、启停、立即运行、pg-boss 每分钟 tick。
- 设置：套餐（自托管诚实版）/ 使用量 / 集成 / API 密钥（一次性展示、吊销、`X-API-Key` 鉴权、CORS 与日志脱敏）。
- 项目内页面：Test Cases 面板页（分组、状态 tabs、编辑计划、全部运行）、Insights 面板页（通过率柱、失败用例）、项目活动日志面板页。
- 运行：环境名透出、Edit tests 按钮、产物可打开、运行完成 toast、面板内运行表（环境/结果/时间/最新/重跑）。
- 聊天：运行中 Stop/Esc、输入框运行态停止按钮、`/` 命令面板、`+` 附件菜单（代码走仓库选择器）、提问卡激活题同步到输入框可作自由回答。
- 侧栏：随路由高亮、最近项目搜索、新建项目行、测试用例/测试运行真实计数、新手清单/活动日志入口、折叠图标栏。
- 首页/开始使用：v4.0 归位到面包屑、hero 视觉块、页面居中、完成度进度条、真实测试列表/排期计数。
- 所有项目：最新结果列改为真实执行聚合（✓/✕）、创建者、来源、相对时间、排序字段用真实 ISO、上一页文案。
- 全局：用户菜单外观文案中文化、子菜单深浅色对比度修复。

## 未完成（按审计输出，P0/P1）

1. 项目 Test Cases：状态时间戳、服务端筛选、优先级/分类筛选菜单。
2. Run 详情：失败解释（failure_summary）、触发来源（manual/schedule/api）标记、分页/加载更多、排序/筛选。
3. 聊天：附件真实上传与文档/Issue 选择、模型选择器真实可用、乐观发送与失败重试、自动滚动/跳到最新、运行错误卡。
4. 计划变更应用/拒绝后自动恢复 Agent；拒绝反馈 toast。
5. 项目设置：重命名项目、环境管理、添加测试账号。
6. 排期运行历史与通过率曲线、时区处理。
7. 通知中心与运行完成提醒（跨页面）。
8. 首页最近更新分页/滚动、侧栏进度环真实计算。
9. Guide options 菜单、Get Started 任务展开/步骤说明。
10. 深色主题下若干细节（图片、选择器、代码块）逐页复核。

## 第十一轮：逐按钮试用新增结论

- 首页排序为「Sort By（Last Activity / Created At / Project Name / Type）+ Order（Ascending / Descending）」两组单选。
- 侧栏项目搜索是命令面板式对话框（输入 → 分组建议：匹配项目 + All Projects / New Project），不是内联过滤框。
- 所有项目 Filter 只有 `Type`（Frontend/Backend 复选）与 `Creator`；没有状态筛选。
- 项目 Share 是弹窗：复制链接、邀请邮箱表单、People with access（成员/邮箱/角色）、「Anyone in My workspace · N person」。
- 项目 Settings 是**面板页**（General / Environment / Run Behavior / Test Files / GitHub Action / Notifications & Ticketing），General 含项目名保存与 Danger Zone 删除；Environment 含 Add Environment。
- 项目页头部在有结果时显示 `3 passed 1 failed 0 blocked 4 tests · Last run X ago`；Suggested 卡随状态变化（Sort out N failure / Read the code / Add your specs）。
- 面板页签可多个并存（General / Environment 各自带 Close）。

### 本轮已补
项目设置面板页（重命名 + 删除 + 环境增删）、分享弹窗（成员与复制链接）、计划勾选真实生效（应用只提交选中用例）、输入框命令按钮、Setup 上下文 tabs 切换、Exploration 计数文案省略零值、运行错误卡片、项目/环境 PATCH/POST/DELETE 接口。

### 仍缺
Run Behavior / Test Files / GitHub Action / Notifications & Ticketing 四个项目设置分页；侧栏命令面板；所有项目 Type/Creator 筛选；首页排序菜单；项目头部汇总串与建议卡。

## 第十二轮已完成（2026-12-08）

- 侧栏：项目模式外「工作区动态」命名与高亮；`/projects/new` 不高亮；最近项目状态改为「有变更待审阅 / N 个会话等待你」；命令面板搜索；新建项目行实底。
- 所有项目：筛选改为类型 + 创建者（含选中态）；首页最近项目排序菜单（四字段 + 升降序）。
- 测试列表：列表页状态聚合徽标、排序、状态筛选、行内运行/添加测试；详情页状态词表（阻塞/运行中）、失败反馈、多项目运行提示、`?add=1` 自动打开添加弹窗。
- 测试排期：`schedules.timezone` 迁移与 Intl 换算；创建弹窗时区；频率列显示时区；运行历史弹窗；`executions.run_source/schedule_id` 记录来源，运行列表/详情显示「排期/API/手动」。
- 项目设置：运行行为 / 测试文件 / 通知 三个分页，`projects.settings` JSONB 保存。
- API 密钥：每工作区最多 2 把活跃密钥（409 + 文案）；member 可见/可管理范围；成员移除后 `X-API-Key` 立即失效；创建失败在弹窗内提示。
- 输入框：真实文档上传 + 附件 chip + 移除；模型选择器显示后端实际模型。
- 运行：面板内运行详情新增阻塞统计、失败卡（重跑失败/全部）、产物列表；运行列表显示来源与用时。
- 全局：运行完成轮询提醒（右上角，失败红色）；深色主题语义色、分隔线、菜单、toast 变量化；首屏防闪白脚本；删除 ProjectRoute 重复主题状态。

## 第十二轮（续）

- 计划：服务端计算 proposed 与 applied 的差异（新增/修改/删除/未变），计划面板显示 diff 汇总与「新增/修改」徽标。
- 活动：启用 `audit_events`，项目更新/环境增删/计划应用拒绝/测试列表/排期/API 密钥写入审计；工作区动态与项目活动日志合并显示「操作」条目并支持筛选。
- 运行：运行列表分页（加载更多）、状态下拉；运行详情失败卡、产物；项目面板 RunPanel 同步补齐。
- 测试用例页：优先级 / 用例集筛选，用例集显示中文名称。
- 开始使用：任务图标、当前任务高亮、点击展开步骤说明。
- 输入框：New Project 页接入 `/` 命令、附件上传、真实模型名。
- 建议卡：按项目状态动态显示「处理 N 条失败 / 扩充测试计划 / 更新代码来源」并可直接发送。

## 测试用例编辑（对照竞品补充）

竞品：在 Test Cases 页点击任意用例，会在右侧打开该用例的详情页签；优先级可切换（High/Medium/Low），Goal 内联编辑，每个步骤可编辑（操作/断言）、删除、在其后插入，底部 Add Step；More Actions 提供加入测试列表与删除；可单独 Run Test。
本项目：
- Test Cases 行支持点击标题或铅笔打开「编辑测试用例」弹窗（弹窗内为等价编辑体验）。
- 可编辑标题、优先级、目标、步骤（操作/断言），支持插入、删除、上移/下移、添加步骤。
- 支持保存（`PATCH /v1/projects/:id/test-cases/:caseKey`，替换步骤并写审计）、删除用例、运行此用例（`POST .../run`）。
- Test Cases 工具栏新增「添加更多测试」，把补充用例的请求交给 Agent。

## 第十二轮（续 2）

- 测试用例页：状态页签补齐待运行/运行中/通过/失败/阻塞；行勾选与全选、运行选中、按名称/优先级/状态排序、收起全部；运行选中接口 `POST /v1/projects/:id/test-cases/run`。
- 用例编辑：编辑弹窗支持步骤上移/下移，新增运行此用例、删除用例；Runs 页「编辑测试」落到 Test Cases。
- 会话：应用计划后在转录中插入「已保存 N 条用例 / 查看用例」；应用并运行时插入「测试运行已开始…」，轮询完成后更新为「运行完成 · N 通过 · M 失败 / 查看运行」；转录自动滚动与「跳到最新」。
- 首页/开始使用：完成度改用 workspace usage 的 runs/repos 计算；首页显示第一项未完成任务与进度条。
- Setup 面板：环境数量与来源数量改为真实数据（environments + repo）。
- 测试列表：从上次运行 banner 补 info 图标与排期说明。
- 运行列表：状态下拉过滤。

## 测试用例详情页（对齐竞品页签）

- Test Cases 点击标题会在右侧打开独立页签（与竞品一致），页签标题为用例名。
- 页面包含：可编辑标题、优先级（High/Medium/Low）、可编辑目标、步骤编辑器（操作/断言、插入、删除、上移/下移、添加步骤）、运行此用例、保存、删除用例。
- 页面为竞品式左右分栏：左侧测试计划（优先级、目标、步骤），右侧预览/运行日志/代码/历史。
- 预览：最近一次运行的视频、运行时间与环境、完整运行入口；通过时显示「测试通过 / 没有检测到错误」，失败时显示 Error/Cause/Fix 与复制修复提示。
- 铅笔按钮保留快速编辑弹窗。

## 第十二轮（续 3）

- 用例页新增「加入测试列表」：可选择现有列表或新建列表并加入（`POST /v1/test-lists/:id/items`、`POST /v1/test-lists`）。
- 用例页新增运行环境选择（多环境时显示），单条用例运行可指定环境（`dispatchCases` environmentName）。
- Test Cases 新增「添加测试」：后端 `POST /v1/projects/:id/test-cases` 在已应用计划版本中创建用例与步骤；前端复用编辑弹窗创建并支持删除。已实测创建/删除。
- 审计事件补充 `test_case.created`。

## 计划级编辑（Add Test / Add Use Case）

- 已应用计划的工具栏新增「添加测试」「添加用例集」。
- 添加测试：填写名称、选择用例集、优先级、目标，写入已应用计划版本；计划面板立即刷新。
- 添加用例集：写入 plan version 的 strategy.categories，计划面板显示 0 条测试的空用例集。
- 计划用例行新增铅笔，直接打开用例详情页编辑。
- 后端：`POST /v1/projects/:id/test-cases` 支持 `categoryName` 自动登记用例集；`POST /v1/projects/:id/plan/categories` 新增空用例集；审计 `plan.usecase_added`。
- 已实测：添加测试 → 出现在用例集；用例详情删除；添加用例集 → 显示 0 条测试；测试数据已清理。
- 已完成：竞品式 Form/YAML 双模式整页编辑与 Save/Cancel 批量保存（用例行默认折叠为摘要，展开后编辑目标与步骤）。

## 环境测试账号（加密存储）

- Setup 环境卡「添加测试账号 / 更新测试账号 / 移除」已实现，账号显示为 `用户名 · ••••后四位`。
- 后端新增：
  - `GET /v1/projects/:id/environments/:envId/account`
  - `PUT .../account`（AES-256-GCM 加密，`SECRET_MASTER_KEY` 派生密钥，仅存密文与 last4，环境 authType=basic）
  - `DELETE .../account`
- 实测：保存后页面显示 `qa-user · ••••ret!`，数据库密文不含明文；移除后 secrets 清空。
- 仍缺：runner 尚未用该账号自动登录（当前用于展示与凭据管理）。

## 通知中心

- 侧栏头部新增铃铛，最近运行完成（含失败）后显示未读红点，每 30 秒刷新。
- 面板列出最近 15 次运行与 10 条审计操作：运行项显示「N 通过 · M 失败」，失败左边红条；点击直接进入运行详情；操作项进入项目活动日志。
- 已读时间存 `localStorage['reintest:notifSeen']`，打开通知后清除红点。
- 后端新增 `GET /v1/workspaces/:id/notifications`（执行聚合 + audit_events + 项目名）。
- 实测：7 条未读 → 打开面板显示运行/操作，点击运行跳转运行详情。

## 排期连续零通过自动暂停

- `schedules` 新增 `auto_pause_after`、`consecutive_zero_pass`、`last_evaluated_run_id`（迁移 0007/0008）。
- 每次 tick 先评估上一次已完成运行：passed=0 则累计，否则清零；达到阈值自动 `enabled=false` 并写 `schedule.auto_paused` 审计；用 last_evaluated_run_id 去重，避免每分钟重复累加。
- 创建排期弹窗新增「连续零通过自动暂停」选项（不暂停/2/3/5 次）；状态徽标 tooltip 显示当前连续零通过次数与阈值。

## 第九轮差距补齐（2026-12-09，ultracode）

### 计划编辑
- Form/YAML 双模式整页编辑：内联优先级/名称/目标/步骤，Form/YAML 切换会先解析 YAML 再回填 Form，避免静默丢失。
- 批量保存 `POST /plan/edits`：原子事务、先校验后写入、支持新增/更新/删除用例与用例集；保存携带 planVersionId，非当前已应用版本返回 409。
- 前端保存前校验空用例集名/空测试名/重复 key；YAML 解析/保存失败保留编辑态并提示。
- 优先级读取统一归一化（P0/P1/P2 → High/Medium/Low）。

### 排期收件人与自动暂停（按竞品语义，站内）
- `schedules.recipients`（工作区成员 id）、`auto_pause_after`、`auto_pause_armed_at`、`consecutive_zero_pass`；`executions.schedule_run_id` 聚合一次触发。
- 自动暂停按“一次触发（可能包含多个项目执行）全部终态后聚合 passed=0 计一次”；达到阈值自动停用并写审计。启用/修改阈值会重新计时。
- 通知中心按收件人过滤排期运行：收件人为空表示全员可见；不会发送邮件。
- 创建排期弹窗新增收件人复选与自动暂停选项。

### 测试列表按项目 pin 环境
- 新表 `test_list_project_environments`（list+project 唯一），详情分组头与添加测试弹窗可选择环境。
- 列表运行按项目 pin 环境创建执行；排期运行优先使用 pin，其次排期环境名；从上次运行创建列表会继承该运行环境。
- 环境删除后 pin 回退默认环境；删除项目最后一条用例会清理 pin。

### 通知中心修正
- 仅终态运行进入通知（completed/failed/cancelled）。
- 已读时间按工作区 key `reintest:notifSeen:<workspaceId>`，首次加载以服务端 now 基线，避免历史全部未读；30 秒轮询仅在标签页可见时执行。
- 面板 aria-modal、Esc 关闭、焦点样式；折叠侧栏隐藏铃铛。

### Runner 测试账号登录
- 新增 `backend/runner/src/auth.ts` 与 `secret-crypto.ts`：从 execution→environment→secrets 读取并解密账号（AES-256-GCM 与 API 同源），Playwright 表单登录、同源导航守卫、捕获 storageState。
- Midscene 每次 newContext 注入 storageState（进程内 per-case 环境变量，运行后删除）；凭据不进入队列/YAML/日志。
- 无账号保持原有行为；账号不完整/登录失败将该用例标为 failed，failureClass=environment_issue，并写入中文 failureSignature。
- runner 已重启验证 worker ready；未用真实登录站点做端到端（当前项目无登录）。

## 2026-12-09 补充验证

- 计划编辑器：实测 Form 添加测试→保存后用例数 7→8；再删除新测试→保存回 7，数据库确认「新测试」清零。
- 批量保存不再用 pruneMissing 全量裁剪，改为 removedCaseKeys 精确删除，避免计划用例超过读取上限时被误删。
- 通知中心：全新工作区 key 首次加载基线为服务端 now，铃铛显示「通知」而非历史未读；面板仍显示历史运行/操作，旧日期显示 12/7。
- 排期创建弹窗：收件人成员复选、连续零通过阈值、时区字段均渲染；测试列表 group 环境 pin 实测写入/清除成功。
- Runner 使用新 auth 代码重启（worker ready）；无账号项目行为不变。

## 2026-12-09 端到端验证补充

- 排期收件人/阈值：浏览器创建「临时排期验证」，DB 确认 auto_pause_after=2、recipients 1 人、auto_pause_armed_at 已设置；随后删除排期，数据清理。
- 自动暂停：构造一次 schedule_run_id 聚合的失败执行并调用 tickSchedules，排期被置为 enabled=false、consecutive_zero_pass=1，且未再派发新执行；日志审计改为 await 写出；测试数据已清理。
- 计划编辑器：Form 添加测试保存后 7→8，删除后 8→7，DB 无「新测试」残留；保存改为 removedCaseKeys 精确删除，避免超过读取上限时误删。
- 通知中心：新工作区首次加载基线为服务端 now，铃铛无历史未读；打开后列表仍展示运行/操作，旧日期显示月/日。
- 计划编辑器取消：有未保存修改时二次确认。

## Runner 登录实测（本地表单）

- 用临时本地登录页（email/password + submit）验证 `loginAndCaptureStorageState`：正确账号返回 `sid=ok` cookie 的 storageState；错误密码抛出 `AuthSetupError: 登录没有成功：登录表单仍然可见。`
- 说明：真实业务站点的登录表单/SSO/CAPTCHA 仍需 `environments.variables.login` 覆盖选择器或后续支持。

## 剩余差距总览（2026-12-09，SSO/验证码/两步登录暂不做）

### P0/P1（影响可见交互）
1. Setup 面板只渲染第一个环境卡；多环境项目需要遍历渲染，并统一管理入口。
2. 排期创建/编辑没有「运行环境」选择（后端已支持 environmentName）。
3. 已完成：测试用例页表头排序、Filter 菜单、计划中/已生成/状态页签、用例集全选与详情分栏。
4. 聊天：无乐观发送与失败重试；文件写入计数等运行中细节仍是简化版。
5. 活动日志：分页未做（当前 30/40 条截断）。
6. 深色主题：仍有少量硬编码浅色/旧组件未逐页复核。
7. 已完成：测试列表级运行历史与状态聚合（环境维度仍为简化）。
8. 排期：运行历史无通过率曲线；收件人过滤未做真实定时验证。

### P2（逐字/逐像素对齐）
9. 已完成：Plan 面板用例集 Actions、YAML 兼容别名、About 弹层、紧凑表单。
10. 已完成：Home hero 插图、Guide options 菜单、最近更新滚动。
11. 已完成：Sidebar 新手清单卡片。
12. 已完成：Setup Test Files/Outputs 数据驱动并链接运行产物。
13. 所有项目/运行列表的表头图标、列宽、徽标细节。
14. 通知中心为自研补充；竞品实测没有铃铛，不作为一致性项。

## 待办（2026-12-09 用户反馈）

- [x] **对话中 Agent 输出仍按纯文本显示 Markdown 源码**：已在 `MarkdownText` 中用 react-markdown + remark-gfm 渲染，历史会话同样生效。
- [x] **运行引擎替换**：已替换为 Playwright Python + LLM Agent，实时 steps/touches、视频、HTML 快照、单测报告与 Re-Run。

## 2026-12-09 完成（本轮）

- 对话 Markdown 渲染：react-markdown + remark-gfm（标题/列表/表格/代码/链接/引用），深色主题样式；状态保存历史消息也生效。
- Runner 技术替换：Midscene 依赖移除；Playwright Python + LLM Agent；DOM 快照+截图+webm 视频；
  实时 steps/touches；单测报告（HTML 快照/截图/视频/代码/Error/Cause/Fix）；运行页实时进度、
  地图节点与右侧 Tests 面板缩略图；Re-Run 全部/仅失败、Have the Agent Look、运行报告。
- 工作流验收修复：P0/P1/P2 优先级统一归一化；Setup 多环境刷新与「管理」入口；Test Cases 默认全部页签；
  项目活动侧栏入口；真实工具计数；项目标题状态布局；/v1/health；repo 404→null；迁移 journal/快照修复并在全新库验证。
- 已移除排期相关待办（用户本轮明确“竞品排期”暂不做）。

## 2026-12-09 完成（竞品用例页与 Agent 编排对齐）

- 用例列表：页签语义对齐为「全部 / 计划中 / 已生成 / 运行中 / 通过 / 失败 / 阻塞」；计划中 = 无步骤，已生成 = 有步骤但未运行；用例集汇总在全部通过时显示「全部通过」；保留排序、筛选、批量运行、收起全部。
- 用例计划编辑器（Form）：用例默认折叠为「优先级 + 名称 + 步数」行，点击箭头展开目标与步骤编辑；保留用例集 Actions、Add Test、Add Use Case、Form/YAML 与 Save/Cancel。
- 用例详情页：改为竞品式左右分栏（左测试计划、右预览）；顶部显示状态徽标；预览页拉取最近运行视频、显示运行时间/环境、完整运行入口；失败时展示 Error/Cause/Fix 与复制修复提示，通过时显示「测试通过 / 没有检测到错误」。步骤默认只读并以类型图标展示，点击任意一行进入编辑（操作/断言、上移/下移、删除、完成）。
- Agent 编排：修复 `run_specialist` 被策略扩展拦截的问题；新增只读工具 `get_run_context`（最近运行/指定运行的用例状态、Error/Cause/Fix、实际步骤、产物），orchestrator 与分析/修复专家可在真实运行证据上工作。
- 实测：orchestrator 调用链 `get_run_context → run_specialist(analyzer)` 成功；分析结论引用真实 run id、失败步骤和错误；前端「调用子 Agent」状态可见，Markdown 表格正常渲染。
- 用例状态改为「每个用例最近一次被运行的记录」，不再只看全项目最近一次运行；单独跑一条用例不会把其他用例的状态重置为未运行。
- 用例「代码」页签与运行报告代码页签改为生成 Playwright / Python 代码，不再显示 JSON。
- 洞察页对齐竞品结构：通过率/待修复/已修复/回归指标卡、下一步卡（查看失败运行 / 重跑 N 条失败用例）、通过率趋势、待修复问题列表、用例集覆盖表（全部/已覆盖/计划中/缺口）。
- 用例详情预览视频增加步骤 HUD：按各步骤耗时估算当前步骤，显示 `#序号 / 总数 + 实际动作`，接近竞品的视频步骤浮层。
- 测试运行面板对齐竞品：搜索 + 筛选弹层（结果/发起者）、可排序「运行」表头、运行时间/最新徽标、环境 chip、通过/失败结果 chip、发起者、行内重跑动作（悬停显示）。
- 工作区布局：对话列与右侧面板之间新增可拖拽分隔条（宽度持久化）；右侧内容取消 1160px 上限，随面板宽度响应式铺满。
- 右侧顶部标签栏：设置/探索/计划改为图标按钮，计划变更显示小徽标；页面标签与「+」分到可横向滚动的标签区，活动标签使用灰色 pill；右侧保留展开/收起图标。
- 页面摘要与翻页合并为同一行（对齐竞品）：后退/前进、`N 次运行 · 最近一次 X`、信息图标紧随文本，复制链接图标固定在右侧；不再出现“导航行 + 摘要行 + 复制行”三行。
- 新建项目会话进入时右侧面板默认折叠；初始 `read_web_page` 不再自动展开 Exploration，只有 `create_project` 提案会展开 Setup。项目确认后，`browser_open` 才允许自动展开 Exploration（草稿项目阶段不会）。
- 会话中间区域新增顶部 header：左侧会话标题，右侧状态（如“项目待创建/等待你的回答”）和面板展开/收起按钮。
- Apply only：应用后立即显示“Agent 正在总结…”；internal-message 要求 Agent 输出手动验证事实、注意事项、已应用计划、未覆盖内容与下一步，替代只有一行保存卡片的体验。
- 计划 YAML 与竞品同一 schema（`useCases/useCase/slug/testCases/id/priority/name/description/steps`，普通行=操作、`assert:`=断言），禁止折行；`yamlToPlan/planToYaml` 互为逆变换，保存后继续走同一套 test_cases/steps → runner → result_steps/artifacts 链路。详见 `docs/parity/test-plan-ir.md`。
- 计划编辑器对齐竞品：顶部“N 条测试 · M 个用例集” + 取消/保存；Form/YAML；用例默认折叠为“优先级点 + 名称 + 步数”，首个用例默认展开为 Priority/Name/Goal/Steps/Delete Test；步骤用操作/断言图标切换。
- 应用计划后派发 `reintest:project-updated`，侧栏测试用例/测试运行计数即时刷新，不再保持置灰。
- 未运行用例详情：只显示“预览 / 历史”页签，预览显示“还没有运行”空状态；运行后才出现运行日志与代码页签。
- 运行交互对齐：点击用例「运行此用例」、运行选中、应用并运行后，在右侧面板自动打开运行 Tab（不离开当前项目页）。
- 运行 Tab 动画：地图页签默认；运行中显示骨架页面卡片 + shimmer、路径描边动画、节点/测试行渐入、底部提示呼吸、测试缩略图 shimmer；地图节点内嵌页面截图缩略图。
- 悬停右侧测试项时高亮该用例在地图中的页面节点与路径，其余节点/边降透明度；点击测试项打开用例结果。
- 点击页面卡片时画布以 550ms 动画把该卡片移动到可视区域中心，再打开 Page Inspector；卡片仍可拖动/点击。
- 在 Page/Element Inspector 中点击 Arrived from、Leads to 的路由时，画布同样以动画把目标页面对应的卡片移动到可视区域中心，并切换到目标页面 Inspector。
- 页面卡片点击打开 Page Inspector：页面路径、截图、Touched here（可点击进入 Element Inspector）、Arrived from / Leads to（点击切换页面 Inspector）、Tests that reached it（点击打开用例结果）；Element Inspector 展示元素、截图、Leads to 与相关测试。
- 点击 Touched here 的元素时：地图自动聚焦该页面卡片，放大截图并用绿色描边圈出元素；元素框来自 Runner 新增的 `element_meta`（index/tag/label/href/box），由 touch 事件落库并经 API 返回。迁移 `0015_execution_touch_meta` 已应用。
- 地图边颜色按经过用例状态着色（绿=全部通过、红=含失败、蓝=悬停高亮），箭头表示跳转方向；禁用单节点拖动，拖拽画布即整体平移。
- 地图改用 `@xyflow/react`（React Flow 13）实现无限画布：点阵 Background、无滚动条、拖拽平移、滚轮缩放、节点可拖动/可选中、Controls 缩放/适应画布；节点使用自定义卡片并内嵌页面截图，边使用贝塞尔 + 箭头。
- 右侧运行 Tab 画布铺满面板高度：地图区域 flex 填充、页面缩略图保持原始尺寸可滚动/缩放，Tests 面板以悬浮卡片固定在画布右侧；移除了运行 Tab 底部“产物”列表，避免画布下方空白。
- Run settings 完整接通：`test_cases.run_settings`（迁移 0014）保存 stepTimeoutMs/device；用例详情弹层可保存；API 在单条运行、批量运行、重跑时把设置随 job 传给 runner；Python 引擎按 device 设置 viewport、按 stepTimeoutMs 设置 Playwright 默认超时（1–120s 限制）。
- 优先级在 API 写入与 YAML 导出时统一归一化（P0/P1/P2、高/中/低 → High/Medium/Low）。
- 运行详情：顶部改为概览卡（摘要 + 彩色指标 chip + 失败说明 + 操作）；List View 按用例集分组，带搜索/状态筛选、分组进度条、状态 chip、测试名、优先级；Map View 测试侧栏增加状态筛选。
- 代码页接入真实代码生成：`POST /v1/projects/:projectId/test-cases/:caseKey/code` 汇总计划步骤、环境与最近运行证据，调用 LLM 生成同步 Playwright + pytest 脚本，做 Python 语法校验并落库 `test_cases.generated_code`（迁移 0016）；前端「代码」页签自动生成、可重新生成/复制。
- Agent 角色改为 Playwright Test Agents 三角色管线：`planner`（🎭 planner，探索应用并输出 Markdown 式计划，经 `propose_test_plan` 落库）→ `generator`（🎭 generator，把计划转成并按实时页面校验 Playwright Test 代码）→ `healer`（🎭 healer，合并原 analyzer+healer：基于运行证据归因、回放失败步骤、修复 plan/code，产品真坏时保持失败）。`run_specialist` 参数、工具子集、orchestrator 提示与代码页生成提示同步更新。
