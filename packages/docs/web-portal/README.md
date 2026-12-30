# Reintest 用户文档

> 用对话让 Agent 探索 Web 应用、提交可审阅的自然语言测试用例，并在真实浏览器中运行与复盘。

**适用**：第一次使用 Reintest 的试用/最终用户，以及负责部署交接、培训和排障的实施同学。 首页内嵌约 59 秒的**产品导览视频**，关键页面配有实机截图与短视频演示（均含配乐与字幕）。本目录是面向用户的简体中文手册，按一个界面或一项能力一页的方式组织，可从头跟做，也可按当前问题跳读。

## 从这里开始

| 入口 | 页面 | 什么时候读 |
|---|---|---|
| 先了解产品全貌 | [什么是 Reintest](getting-started/overview.md) | 第一次接触 Reintest，先弄清它解决什么问题、由哪些部分组成、界面入口在哪里 |
| 动手跑通第一个项目 | [快速开始：跑通第一个项目](getting-started/quickstart.md) | 已有可访问的 Web 应用地址，想用 10–15 分钟走完从对话、探索、提案、应用并运行到回放与失败分析的完整闭环 |
| 先看 59 秒产品导览 | [产品导览视频](assets/videos/product-tour.mp4)（首页内嵌） | 想先快速了解完整闭环与界面全貌，再开始动手 |
| 查术语与界面原文 | [核心术语](concepts/key-terms.md) | 看到测试计划、行为证据、清理验证、会话等词不确定含义或对应界面时 |

## 文档分组导航表

以下按 10 个分组列出全部 39 篇正文页。每页只回答一个主要问题，页尾给出下一步链接。

### 文档首页与快速开始

| 页面 | 用途 |
|---|---|
| [什么是 Reintest](getting-started/overview.md) | 产品定位、解决什么问题、核心组成、完整流程与界面地图 |
| [快速开始：跑通第一个项目](getting-started/quickstart.md) | 10–15 分钟从登录到首次运行结果与复盘的跟做步骤 |

### 核心概念

| 页面 | 用途 |
|---|---|
| [核心术语](concepts/key-terms.md) | 冻结全站术语与界面原文，辨析易混概念 |
| [测试生命周期与里程碑](concepts/testing-lifecycle.md) | 从探索到提案、运行、修复、回归的全流程，以及 Agent 内部里程碑在界面上的表现 |
| [角色、权限与可见范围](concepts/permissions-and-visibility.md) | 工作区 4 种角色、会话私有、viewer 只读与 API 密钥权限 |

### 项目创建与 Agent 对话

| 页面 | 用途 |
|---|---|
| [新建项目与「设置」页签](core/web/new-project-setup.md) | 新建项目页、草稿项目、确认创建与右侧「设置」页签的内容 |
| [与 Agent 对话：会话、命令与实时状态](core/web/agent-chat.md) | 对话界面、斜杠命令、实时状态、步骤卡、停止与面板跟随规则 |
| [待确认卡片：确认卡、问题卡与安全卡](core/web/pending-cards.md) | 三类等待卡片的字段、按钮、提交结果与过期处理 |
| [探索与探索笔记](core/web/exploration-notes.md) | 「探索」页签的实况浏览器、Exploration Notes、已打开与已读取页面 |
| [与 Agent 沟通：提示写法与修改已有用例](core/web/prompting-agent.md) | 好指令的要素、可复制提示配方、修改已有用例的三条路径与常见反模式 |

### 测试设计与用例

| 页面 | 用途 |
|---|---|
| [行为证据、清理验证与测试设计进度](core/web/behavior-evidence-cleanup.md) | Agent 写用例前的行为验证、清理验证闸门与覆盖追踪 |
| [多角色与权限差异测试](core/web/multi-role-testing.md) | 同环境多角色配置、分角色取证、角色 chip 审阅、按角色运行与排错 |
| [测试用例提案与「计划」页签](core/web/test-plan-proposal.md) | 审阅 diff、勾选语义、仅应用、应用并运行、拒绝与 Form/YAML 编辑 |
| [测试用例列表、编辑与运行入口](core/web/managing-test-cases.md) | 用例列表、筛选、新建/编辑/删除与各运行入口的真实行为 |
| [测试用例怎么写才算合格](core/web/test-case-contract.md) | 通过标准、操作与断言、唯一前缀、清理、行为引用等契约及自动校验边界 |

### 运行与回放

| 页面 | 用途 |
|---|---|
| [测试如何执行：运行时浏览器 Agent](core/web/execution-runtime.md) | 从派发到终态裁决的阶段、证据产物、状态语义与执行限制 |
| [测试运行与运行详情：运行列表、列表视图与报告](core/web/runs-and-views.md) | 触发运行、运行列表、详情头部、列表视图与 HTML 报告 |
| [运行地图与运行调度：地图视图、页面检查器与用例详情](core/web/run-map-view.md) | 地图视图、自动运镜、页面/元素检查器、调度分组与用例详情 |
| [用例详情：步骤回放、录屏与失败分析](core/web/step-replay.md) | 步骤回放与运镜·元素框选、录屏回放、分析/运行日志/控制台、代码与历史 |
| [重新运行与失败分析与修复](core/web/rerun-and-failure-heal.md) | 重跑、「让 Agent 看看」、`/failures`、修复状态、验证运行与升级规则 |

### 总览与洞察

| 页面 | 用途 |
|---|---|
| [首页：测试看板与项目果园](results/dashboard.md) | 登录后首页的 KPI、运行趋势、需要关注、最近运行与项目果园 |
| [所有项目与项目页导览](core/web/project-workspace.md) | 「所有项目」列表、项目搜索、项目模式侧栏与项目页整体结构 |
| [项目洞察](results/insights.md) | 通过率、待修复问题、通过率趋势与用例集覆盖 |

### 项目设置

| 页面 | 用途 |
|---|---|
| [环境与角色账号](project-settings/environments.md) | 多环境、环境内多角色、测试账号凭据与自定义变量 |
| [项目来源与项目记忆（项目上下文）](project-settings/project-context.md) | Gitea 代码仓库、项目文档与项目记忆 |
| [项目设置：名称与删除项目](project-settings/general.md) | 项目设置入口、改名、项目 ID 与删除项目的级联影响 |
| [运行设置：Step timeout 与 Device](project-settings/run-settings.md) | 用例级 `Step timeout` 与 `Device` 的字段、保存与限制 |

### 自动化与通知

| 页面 | 用途 |
|---|---|
| [测试列表](automation/test-lists.md) | 测试列表页的搜索、筛选、排序、卡片操作、从上次运行创建与运行入口 |
| [测试列表详情：用例管理、运行与结果](automation/test-list-detail.md) | 按项目分组、固定运行环境、添加/移出用例、结果与设置页签 |
| [测试排期](automation/test-schedules.md) | 每小时/每天/每周排期、时区、连续零通过自动暂停与立即运行 |
| [CI 集成与脚本调用：触发运行、轮询与判定](automation/ci-integration.md) | 可复制的最小 CI 脚本、测试列表与修复调用、错误码与轮询建议 |
| [通知、项目活动日志与工作区动态](automation/notifications-and-activity.md) | 站内通知、运行完成提醒、项目活动日志与工作区动态 |

### 工作区与管理

| 页面 | 用途 |
|---|---|
| [工作区与成员管理](admin/workspaces.md) | 切换/创建工作区、工作区设置页签与成员只读列表 |
| [分享项目：链接复制与访问范围](admin/sharing.md) | 三种分享入口、分享弹窗与链接的实际访问范围 |
| [个人资料与外观](admin/profile-and-appearance.md) | 个人资料只读信息、工作区角色与浅色/深色外观 |
| [API 密钥](admin/api-keys.md) | 创建、一次性展示、吊销、上限与 `X-API-Key` 用法 |
| [Agent 设置](admin/agent-settings.md) | 内置/自定义 Agent、Soul、工具、Skill 展示、子 Agent 编排、调用时机与模型 |

### 常见问题与排障

| 页面 | 用途 |
|---|---|
| [常见问题（FAQ）](faq.md) | 能力边界、凭据与数据、模型、清理、与 TestSprite 的差异 |
| [故障排查](troubleshooting.md) | 按症状组织的登录、探索、卡片、计划、运行、修复、排期等问题处理 |

## 推荐阅读路径

1. **第一次试用**：[什么是 Reintest](getting-started/overview.md) → [快速开始：跑通第一个项目](getting-started/quickstart.md) → [核心术语](concepts/key-terms.md) → [测试用例提案与「计划」页签](core/web/test-plan-proposal.md) → [测试如何执行：运行时浏览器 Agent](core/web/execution-runtime.md)。先把完整闭环走通，再回头补齐概念。
2. **想审阅、修改或迭代用例**：[测试用例提案与「计划」页签](core/web/test-plan-proposal.md) → [测试用例列表、编辑与运行入口](core/web/managing-test-cases.md) → [与 Agent 沟通：提示写法与修改已有用例](core/web/prompting-agent.md) → [测试用例怎么写才算合格](core/web/test-case-contract.md) → [行为证据、清理验证与测试设计进度](core/web/behavior-evidence-cleanup.md)。弄清提案的勾选与编辑语义、如何让 Agent 修改用例，以及 Agent 写用例前必须满足的约束。
3. **运行失败之后**：[测试运行与运行详情：运行列表、列表视图与报告](core/web/runs-and-views.md) → [运行地图与运行调度：地图视图、页面检查器与用例详情](core/web/run-map-view.md) → [用例详情：步骤回放、录屏与失败分析](core/web/step-replay.md) → [重新运行与失败分析与修复](core/web/rerun-and-failure-heal.md) → [故障排查](troubleshooting.md)。按先看结果、再看地图与回放、然后重跑或让 Agent 看看、卡住时排查的顺序处理。
4. **多角色权限测试与项目管理**：[环境与角色账号](project-settings/environments.md) → [多角色与权限差异测试](core/web/multi-role-testing.md) → [所有项目与项目页导览](core/web/project-workspace.md) → [与 Agent 对话：会话、命令与实时状态](core/web/agent-chat.md) → [项目设置：名称与删除项目](project-settings/general.md)。适合需要验证管理员/成员差异，或整理项目与环境的同学。
5. **实施与管理员**：[角色、权限与可见范围](concepts/permissions-and-visibility.md) → [工作区与成员管理](admin/workspaces.md) → [分享项目：链接复制与访问范围](admin/sharing.md) → [Agent 设置](admin/agent-settings.md) → [API 密钥](admin/api-keys.md) → [CI 集成与脚本调用](automation/ci-integration.md) → [常见问题（FAQ）](faq.md)。覆盖权限、凭据、模型、工作区配置与 CI 接入方式。

## 适用范围与边界

- 本手册面向自托管的 Reintest 实例，内容对应 2026-12-30 的仓库源码（`frontend/src`、`backend/*`、`packages/shared`）。
- 当前仅支持 **Web 应用端到端测试**，不支持 API 测试；项目类型中的「后端」选项只作展示与筛选，不代表支持 API 或后端测试。
- 不包含部署与本地开发环境搭建（见根 [`README.md`](../../../README.md) 与 [`AGENTS.md`](../../../AGENTS.md)），也不包含内部研究与验收记录（见 `docs/optimization/`）。

| 文档类型 | 位置 | 面向谁 |
|---|---|---|
| 用户文档（本手册） | `packages/docs/web-portal/` | 试用/最终用户与实施同学 |
| 开发者与维护者文档 | 根 [`README.md`](../../../README.md)（部署与本地开发）、[`AGENTS.md`](../../../AGENTS.md)（Agent 架构与定义准则）、[`sandbox/README.md`](../../../sandbox/README.md)（会话沙箱） | 开发者、维护者、部署管理员 |
| 内部研究与验收记录 | `docs/optimization/` | 产品/研发内部；可能过期，不代表当前产品规格 |
| 内部 QA 测试数据集 | `docs/test-datasets/` | 内部回归与验收 |
| 本地实验输出 | `docs/experiments/`（本地生成，当前未纳入版本库） | 实验与分析同学 |

## 文档约定

- **界面文案**：按钮、菜单、页签、字段、状态与提示等界面原文统一用「」标出；代码、路径、URL、命令与占位符用反引号。菜单路径写成「设置 → Agent」。
- **页面结构**：每页先给一句导语与适用场景，再给界面读法表或操作步骤（动作 + **你会看到**），随后说明限制与常见问题，页尾给出 `下一步` 清单。
- **链接口径**：站内链接全部为相对当前文件的路径，带 `.md` 后缀，不带 `./`。站点路径以 `packages/docs/web-portal/` 为根换算：本页直接写作 `getting-started/overview.md`、`core/web/agent-chat.md`；一级目录页写作 `../concepts/key-terms.md`、`../core/web/agent-chat.md`；`core/web/` 下的二级目录页指向其他分组或根页面时用 `../../`（如 `../../concepts/key-terms.md`、`../../faq.md`）。
- **截图、图注与视频**：实机截图放在 `assets/screenshots/`（WebP，宽 1440），演示视频放在 `assets/videos/`（MP4 / H.264 + AAC，1280×720，含配乐与字幕）。正文用 `<figure>` 包住 `<img loading="lazy">` 或 `<video controls preload="metadata" poster="…">`，并配 `<figcaption>` 说明图中编号与要点。截图来自本地 Reintest 实例，示例项目名与数据仅作演示。
- **文档工作区与站点**：`packages/docs/` 是 monorepo 内的独立文档工作区（包 `@reintest/docs`；`docs/` 保留内部研究/数据集），用户文档位于 `packages/docs/web-portal/`，站点主题在 `packages/docs/site/`，构建脚本在 `packages/docs/scripts/`。侧栏「文档」打开的 `/docs/index.html` 即由本目录生成的静态站点（分组导航、全文搜索、本页目录、深色模式、Mermaid 图表、截图与视频）。修改 Markdown 或增删 `assets/` 中的截图/视频后，运行 `pnpm docs:build`（等价 `pnpm --filter @reintest/docs build`）重新生成到 `packages/docs/dist/`（需要本机有 `pandoc`）；`pnpm docs:dev` 可在 `:36014` 独立预览，前端开发/构建由 Vite 插件自动挂载 `/docs/`。
- **时效**：界面文案、默认值与限制以当前代码和部署配置为准。本手册更新日期：2026-12-30；视频与截图取自同一日的本地实例。

## 反馈与勘误

如果文档与当前界面不一致，优先以仓库源码 `frontend/src`、`backend/*` 与 `packages/shared/src` 为准。反馈时请附上页面路径、界面原文、你的操作步骤与预期结果，通过仓库问题或团队内部渠道交给维护者；也可以直接修改对应 Markdown 页面。反馈内容中不要包含真实账号密码、Token 或内网地址。
