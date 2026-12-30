# PRD: Release 发布模块

> 说明：仓库 `docs/requirement-usecases/需求文档/` 下此前没有独立的发布模块需求文档（仅 `需求文档全局.md` 中有 Release 实体与 3.4 发布章节的简要描述）。本文档基于当前代码实现反向梳理、整理而成，规则与字段以现有实现为准；“实现现状备注”用于标注当前实现的边界或未提供 UI 入口的能力。

## Introduction

Release（发布）是工作空间内的版本发布批次，用于把一个或多个工作项归入同一版本，管理发布范围、发布状态、负责人、目标日期、版本标签、分类标签、组件与更新日志。发布分为两种归属：

- **应用级发布**：`project_id` 为空，归属于整个工作空间。
- **项目级发布**：`project_id` 指向某个项目，只在项目内管理，添加工作项时只允许加入该项目的工作项。

发布模块的入口位于工作空间级导航（`/workspaceSlug/releases`）以及项目级导航（`/workspaceSlug/projects/:projectId/releases`，受项目特性开关 `release_view` 控制）。工作空间和项目都支持独立的版本标签字典与分类标签字典。

## Goals

- 支持在工作空间或项目下创建、编辑、删除、查看发布
- 发布状态支持未发布、预发布、正式发布、已取消，支持列表快捷修改
- 发布可关联负责人、目标日期、版本标签（单选）、分类标签（单选展示）、组件（多选），并记录进度与更新日志
- 支持通过“添加现有工作项 / 新建工作项”管理发布范围，并展示按状态分组的发布工作项列表
- 项目级发布限制范围只能包含本项目的工作项
- 支持工作区级与项目级两套发布标签/分类标签字典，项目内有专属字典时优先使用项目字典，否则回退工作区字典
- 提供组件列表与组件代码仓标签的外部接口代理能力，便于发布关联外部 reinnex 组件
- 通过 RBAC 权限（`release:view` / `release:create` / `release:edit` / `release:delete`）控制访问与操作

## 范围与边界

**范围内：**
- 发布的增删改查、状态流转、列表筛选与计数
- 发布与工作项的多对多关联（发布侧添加/移除；工作项侧通过 `release_ids` 设置）
- 发布更新日志（图标、标题、富文本正文）
- 发布版本标签字典、分类标签字典（工作区级 + 项目级）
- 项目特性开关 `release_view` 及项目内发布入口
- 外部组件接口代理（组件列表、组件代码仓标签）
- 发布相关事件总线事件

**范围外 / 当前实现未提供：**
- 发布审批流、发布与里程碑/周期的自动联动
- 发布工作项列表中的工作流状态流转选择器（当前直接列出项目状态列表并调用工作项更新接口，由后端工作流校验兜底）
- 代码仓版本（`repo_tags`）的前端编辑界面：后端模型、存储与接口入参已支持 `repo_tags`，但前端创建弹窗、编辑弹窗与详情页均未提供编辑 UI
- 工作项创建/更新时通过 `release_ids` 关联发布的跨项目约束校验（发布侧添加工作项时才强制项目级发布只能加入该项目的工作项；工作项侧批量更新仅校验发布属于当前工作空间）

## 角色与权限

| 权限点 | 说明 |
|--------|------|
| `release:view` | 查看发布列表、发布详情、发布工作项、更新日志、发布标签字典、组件与组件标签 |
| `release:create` | 创建发布（应用级需工作空间权限；项目级发布允许对目标项目拥有该权限的项目管理员创建） |
| `release:edit` | 编辑发布属性、添加/移除工作项、保存更新日志、管理发布标签字典与分类标签字典 |
| `release:delete` | 删除发布 |

权限判定规则（后端 handler）：

- `canOnWorkspace`：超级管理员或具备工作空间级 `release:<action>` 权限。
- `canOnProject`：具备工作空间级 `release:<action>` 权限，或对目标项目具备 `release:<action>` 项目权限。
- `canOnRelease`：具备工作空间级 `release:<action>` 权限，或对发布所属项目具备 `release:<action>` 项目权限。
- 创建发布时：请求带 `project_id`（或项目路由）按 `canOnProject(..., "create")` 校验；应用级发布按 `canOnWorkspace(..., "create")` 校验。
- 更新发布时变更归属：清空 `project_id` 变为应用级需要工作空间 `release:edit`；变更到其他项目需要目标项目 `release:edit`。
- 路由层对列表/详情/工作项查询/日志查询挂载 `release:view` 中间件；更新、删除、工作项增删、日志保存、发布创建等由 handler 内显式权限校验兜底（未挂路由中间件）。
- 项目级权限种子：项目管理员（`projects` 作用域 `admin` 角色）通过迁移 `039_release_project.sql` 获得全部 `release` 权限；项目系统角色 `member` / `commenter` / `guest` 通过迁移 `042_project_release_feature.sql` 获得 `release:view`。

前端权限表现：

- 发布列表页 `canCreate`：项目内发布使用当前项目权限 `release:create`，工作空间发布使用 `hasWorkspacePerm("release:create")`。
- 列表项编辑/删除：工作空间 `release:edit`/`release:delete` 或该项目 `user_permissions` 包含对应权限。
- 发布详情页 `canEdit`：工作空间 `release:edit` 或发布所属项目 `release:edit`。
- 工作空间设置“发布”菜单可见性由 `release:view` 控制，但页面内标签字典编辑按钮的 `canEdit` 取工作空间 `workspace:edit`（见“实现现状备注”）。
- 项目设置“功能 → 发布”页的开关由 `Project:edit` 权限控制；标签字典编辑 `canEdit` 为工作空间 `release:edit` 或项目 `release:edit`。

项目特性开关 `release_view`：

- `projects.release_view` 字段为 `boolean NULL DEFAULT true`；项目未设置时前端默认按 `true` 处理（`project?.release_view ?? true`）。
- 关闭后，项目导航中的“发布”入口与项目发布路由隐藏/不可用；不影响工作空间级发布入口。

## 核心概念与规则

### 1. 发布状态

发布状态枚举（数据库 CHECK 约束 + 服务层校验）：

| 值 | 展示名 | 颜色 Token | 图标 |
|----|--------|-----------|------|
| `unreleased` | 未发布 | `--cds-support-warning` | Clock |
| `prereleased` | 预发布 | `--cds-support-info` | CircleDot |
| `released` | 正式发布 | `--cds-support-success` | CheckCircle2 |
| `cancelled` | 已取消 | `--cds-text-disabled` | XCircle |

规则：
- 创建时未传状态默认 `unreleased`；状态非法返回 `ErrInvalidStatus`。
- 状态可在流程中任意修改，没有强制流转顺序；任何有编辑权限的用户可通过列表行内状态下拉、详情页属性或编辑弹窗修改。
- 状态只影响展示、筛选、计数及更新日志的默认图标，不锁定发布内容或工作项编辑。

### 2. 发布归属与名称唯一性

- 发布可关联一个项目（`project_id`），也可不关联（应用级）。
- 关联项目必须属于同一工作空间且未删除，否则服务层返回 `ErrProjectNotFound`。
- 名称约束：
  - 名称必填（创建请求 `binding:"required"`，数据库 `varchar(255)`）。
  - 数据库唯一索引按作用域区分：同一工作空间内有 `project_id` 的发布在 `(workspace_id, project_id, name)` 未删除范围内唯一；应用级发布（`project_id IS NULL`）在 `(workspace_id, name)` 未删除范围内唯一。
  - 服务层捕获 PostgreSQL `23505` 唯一冲突并返回 `release name already exists in this workspace`；前端创建/编辑弹窗识别 `already` 后提示“该名称已存在，请更换”。
- 项目或工作空间删除时：`project_id` 外键为 `ON DELETE SET NULL`，项目被删除后发布变为应用级；发布本身为软删除（`deleted_at`）。
- `Update` 接口可通过 `project_id` 变更归属：空串转为 `NULL`；变更目标项目需同样通过工作空间校验。
- 更新时描述字段特殊：`description != ""` 才更新，空描述不会覆盖旧描述；`tag`/`labels`/`components`/`target_date`/`lead_id`/`repo_tags` 等指针字段可传入空值实现清空或替换。

### 3. 发布属性

- **版本标签 `tag`**：字符串，单选；前端从发布标签字典选择，存标签名称；可清空。
- **分类标签 `labels`**：字符串数组，后端支持数组；前端交互按单选实现（选择时替换为 `[labelName]`，再次点击或选择“无”清空为 `[]`）；读取时展示第一个标签并按字典颜色着色。
- **组件 `components`**：字符串数组（存组件 `code`）；创建弹窗要求至少选择一个组件；详情页可多选/清空；选项来自外部组件接口（见第 6 节）。
- **目标日期 `target_date`**：`YYYY-MM-DD`；服务层按 `2006-01-02` 解析，创建传空表示未设置；前端 DateRangePicker 单选，更新传 `null` 可清空。
- **负责人 `lead_id`**：工作空间成员用户 ID（过滤 `guest` 角色后可选）；可清空为 `null`。
- **描述 `description`**：富文本 HTML；仅在概览页只读展示（空描述或 `<p></p>` 不展示），编辑通过发布编辑弹窗中的富文本编辑器修改。
- **进度 `progress`**：后端 `enrichRelease` 计算 = 关联工作项中 `state_group_name = 'completed'` 的数量 / 工作项总数 × 100（无工作项时为 0）；前端 store 在添加/移除工作项后按 `state_group_name === "completed"` 本地重算。
- **创建人**：创建请求携带的用户；详情返回 `created_by_user` 简要信息。

### 4. 发布与工作项

- 关联表 `release_work_items`，主键 `id`，唯一约束 `(release_id, work_item_id)`。
- 发布侧添加工作项：`POST /api/v1/release/:release_id/work-items`，请求 `{ work_item_ids: string[] }`；插入使用 `ON CONFLICT (release_id, work_item_id) DO NOTHING`，重复添加幂等。
  - 若发布关联了项目，服务层通过 `HasWorkItemsOutsideProject` 检查是否存在不属于该发布项目的未删除工作项，发现则返回 `ErrWorkItemsOutsideProject`，整批不插入。
  - 添加时工作项是否存在/是否已删除由数据库外键或查询约束兜底（当前插入语句直接按 UUID 写入关联表）。
- 发布侧移除工作项：`DELETE /api/v1/release/:release_id/work-items/:work_item_id`，硬删除关联记录。
- 发布工作项摘要：`GET /api/v1/release/:release_id/work-items` 返回 `WorkItemBrief`（ID、标题、序号、identifier、状态名、状态颜色、状态分组、优先级），identifier 由项目 `identifier`（缺失时 `PLANE`）拼接 `-sequence_id` 生成，按 `sequence_id DESC` 排序。
- 发布完整工作项：`GET /api/v1/workspace/:workspace_id/releases/:release_id/full-work-items` 返回完整工作项列表并批量加载指派人、标签；发布详情“范围”Tab 使用该接口展示。
- 工作项侧关联发布：
  - 工作项详情返回 `releases: ReleaseRef[]`（`id`、`name`、`status`，过滤已删除发布），由 `queryReleasesByIDs` 批量查询。
  - 工作项创建请求可带 `release_ids`，逐个调用 `AssignToRelease`；更新请求带 `release_ids`（非 nil）时调用 `SetReleases` 全量替换（先删后插）；批量更新也支持 `release_ids`，并校验所有发布属于当前工作空间。
  - 工作项属性面板“发布”字段使用 `ReleaseSelector`，支持多选、搜索、清空（“无发布”），调用工作项更新接口保存。
  - 在发布详情“范围”Tab 中，可通过“添加工作项”下拉选择“添加新工作项”（打开工作项创建弹窗并默认带入当前发布 `release_ids` 和发布所属项目）或“添加现有的工作项”（打开选择弹窗）。
- 发布软删除后，工作项详情不再返回该发布（查询条件 `r.deleted_at IS NULL`）；`release_work_items` 关联记录不做物理清理。

### 5. 更新日志（ReleaseLog）

- 每个发布 1:1 对应一条 `release_logs` 记录（`release_id` 唯一）；创建发布时服务层自动插入一条空日志（`ON CONFLICT DO NOTHING` 语义）。
- 字段：`logo_props`（JSON 字符串，表情/图标配置）、`description_html`（富文本 HTML）、`description_json`（预留，当前前端不读写）。
- `UpsertLog` 逻辑：先 UPDATE 已存在记录，各字段使用 `COALESCE($n, 原字段)`，未传字段保持原值；若无记录则 INSERT；所有字段均可为空。
- 发布详情“更新日志”Tab：
  - 顶部支持 Emoji/图标选择器，选择后立即调用 `upsertLog({ logo_props })`；无自定义图标时默认展示 Rocket 图标。
  - 标题文本框与发布名称双向同步：初始取 `release.name`，失焦且内容变化时调用更新接口保存名称；`maxLength=255`，显示字符计数。
  - 正文使用 TipTap 富文本编辑器，输入后 1.5 秒防抖保存 `description_html`；页面卸载时若有未保存内容会 flush 一次；保存中显示 spinner，保存成功显示对勾。
  - 首次加载或切换发布时会清除上一条发布的日志状态，等待当前发布日志返回后再初始化编辑器，避免串数据。

### 6. 外部组件接口代理

- 配置项：
  - `ComponentAPIURL`：组件接口基础地址，默认 `https://reinnex.dev.rdev.tech/reinnex/api/v1/app/{workspaceId}/component`，其中 `{workspaceId}` 会被替换为路径中的工作区 ID。
  - `ComponentAPISkipTLSVerify`：是否跳过外部接口 TLS 校验。
- 代理接口（需 `release:view`）：
  - `GET /api/v1/workspace/:workspace_id/components`：返回组件列表（`Component`，含 `id`、`code` 等字段）。
  - `GET /api/v1/workspace/:workspace_id/components/:component_id/tags`：拼接外部地址 `/{component_id}/repo/tags`，返回组件代码仓标签列表。
- 代理请求会转发用户 `Authorization` Header；解析统一响应结构 `{ code, message, data }`，仅 `code == 200` 视为成功，否则将 `message` 作为错误返回（`COMPONENT_API_ERROR`）。
- 前端创建/编辑发布弹窗、发布详情属性中的组件下拉均调用组件列表接口；前端 service 未暴露组件标签接口，也未实现 `repo_tags` 选择 UI。

### 7. 发布标签字典与分类标签字典

- 两张字典表：`release_tag`（版本标签）与 `release_labels`（分类标签）。
- 作用域：
  - 工作区级：`project_id IS NULL`，通过 `/api/v1/workspace/:workspace_id/release-tags`、`/release-labels` 管理。
  - 项目级：`project_id` 指向项目，通过 `/api/v1/project/:project_id/release-tags`、`/release-labels` 管理；路由层校验标签/分类必须属于该项目（否则 `RELEASE_TAG_NOT_FOUND` / `RELEASE_LABEL_NOT_FOUND`）。
- 列表按 `created_at DESC` 排序；删除为软删除。
- 版本标签仅名称（`name varchar(255)`）。
- 分类标签含名称与颜色（`color varchar(7)`，默认 `#6b7280`）；更新时使用 `COALESCE(NULLIF($2,''), name)` 与 `COALESCE(NULLIF($3,''), color)`，空串保留旧值。
- 前端字典优先级：项目存在且项目级字典**非空**时使用项目级字典，否则回退工作区级字典；列表页加载发布列表后会对出现的 `project_id` 调用 `ensureProjectTags/Labels` 预取（已有缓存不重复请求）。
- 设置入口：
  - 工作空间设置 → 发布（`workspace-slug/settings/release`）：Tabs“发布Tag”/“标签”，管理 workspace 级字典。
  - 项目设置 → 功能 → 发布（`.../settings/features/releases`）：顶部“发布”功能开关（切换 `projects.release_view`），下方 Tabs 管理项目级字典。
- 字典组件行为：内联新增/编辑（Enter 提交、Esc 取消）、删除前内联确认“确定删除此标签？”、无权限禁用；分类标签提供 10 色调色板（`RELEASE_LABEL_COLORS`），默认选中第 5 个颜色。

### 8. 列表、筛选与统计

- 接口：`GET /api/v1/workspace/:workspace_id/releases`（应用级或通过 query `project_id` 过滤）、`GET /api/v1/project/:project_id/releases`（项目级列表）；支持 query `status`、`search`、`project_id`。
- 排序：按 `updated_at DESC`；列表仅返回未删除发布，并附带每个发布的负责人、创建人、工作项摘要、代码仓标签与进度。
- 响应同时返回四个状态计数 `unreleased_count` / `prereleased_count` / `released_count` / `cancelled_count`，计数按工作空间/项目范围统计（不受 `status` 筛选影响）。
- `search` 在服务层对 `name` 与 `description` 做大小写不敏感子串匹配（`containsIgnoreCase`）。
- 前端发布列表页：
  - 4 个状态 Tab，带各自计数；切换 Tab 重新加载请求并传 `status`。
  - 当前 Tab 列表为空时展示空态与创建按钮（有权限时）。
  - 列表行展示：进度圆环（已完成/总数，无工作项为 0）、名称、状态快捷下拉、目标日期选择器、负责人选择器、分类标签单选 Popover（再次点击已选项取消）、版本标签单选 Popover、行操作菜单（编辑/删除）。
  - 快捷更新通过 `quickUpdate` 调用更新接口（只传变更字段），失败 `alert("更新失败: " + msg)`。
  - 行点击跳转发布详情：项目内发布跳 `/${workspaceSlug}/projects/:projectId/releases/:releaseId`，否则跳 `/${workspaceSlug}/releases/:releaseId`。
  - 工作空间发布列表创建弹窗可选择归属项目（根据 `release:create` 权限过滤可选项目）；项目内发布列表创建时锁定该项目（`lockedProjectId`），调用项目级创建接口。

### 9. 前端创建/编辑弹窗

- 组件 `CreateReleaseModal`，创建/编辑共用：
  - 标题：创建时为“创建发布”，编辑时为“编辑发布”。
  - 状态：编辑模式可通过下拉修改（未发布 Lock / 预发布 CircleDot / 正式发布 Rocket / 已取消 Ban）；创建模式默认 `unreleased`。
  - 名称：必填，Input。
  - 描述：`RichTextEditorWithRef`，保存为 HTML，占位符“按'/'使用命令”。
  - 组件：从外部组件接口加载，`MultiSelect`，值为组件 `code`，必填（未选组件时提交按钮禁用），加载中显示“加载中...”。
  - 目标日期：DateRangePicker 单选，提交格式 `YYYY-MM-DD`。
  - 负责人：成员选择（仅工作空间成员，过滤 guest），提取第一个 ID 提交。
  - 版本标签：Select，选项来自 `tagsForProject(projectId)`，未选时不提交 `__none__`。
  - 分类标签：LabelSelector，选项来自 `labelsForProject(projectId)`；提交时把选中的 label id 映射为名称数组；编辑回显时按名称反查 label id（字典中不存在的名称会丢失）。
  - 归属项目：有工作空间 `release:create`（编辑时为 `release:edit`）权限的可用应用级，否则只能选择自己有权限的项目；项目内创建锁定为当前项目；编辑时保留当前归属项目。
  - 提交校验：名称非空、至少选一个组件、且（有应用级权限或已选项目）。
  - 创建时项目内调用 `createForProject`，否则调用工作空间 `create`；编辑调用 `updateRelease`；错误信息含 `already exists`/`already` 转换为“该名称已存在，请更换”，否则展示后端 `message` 或“保存失败”。
  - 当前未提供 `repo_tags` 编辑项。

### 10. 发布详情页

- 路由：`/workspaceSlug/releases/:releaseId` 与 `/workspaceSlug/projects/:projectId/releases/:releaseId`（同一组件，面包屑返回路径根据是否存在路径 `projectId` 决定）。
- 顶部面包屑：“发布 / 发布名称”。
- 三个 Tab：概览、范围、更新日志。
- 概览：
  - 标题为发布名称。
  - 属性行：状态、目标日期、负责人、版本标签、分类标签、组件，均有权限时可点击 Popover 快捷修改（调用 `quickUpdate`），无权限时只读。
  - 描述：只读富文本展示（空或 `<p></p>` 不显示）。
  - 进度：进度条 + 已完成 / 待处理 / 已取消工作项数量（待处理 = 总数 - 已完成 - 已取消）。
- 范围：
  - 标题“范围”；有编辑权限时显示“添加工作项”下拉：添加新工作项 / 添加现有的工作项。
  - 发布工作项列表按状态分组（分组顺序 backlog → unstarted → started → completed → cancelled），支持行内修改状态、优先级、截止日期、标签；点击行打开工作项详情侧滑面板（IssuePeekOverview）。
  - 有权限时行操作可“从发布中移除”，弹出确认框“从发布中移除”。
  - 空态：“发布范围为空”。
- 添加现有工作项弹窗：
  - 发布关联了项目时锁定只能从该项目选择；否则列出当前用户加入的项目并可通过下拉切换项目加载工作项（切换项目不重置已选 ID）。
  - 已存在于发布中的工作项会被排除；支持按标题或 identifier 搜索；多选后提交 `addWorkItems`。
  - 加载中、无匹配工作项、项目下无工作项均有对应提示；底部显示“已选择 N 项”。
- 更新日志：见第 5 节。

### 11. 事件总线

发布创建/更新/删除会通过 `eventbus.EmitFromContext` 发出事件：`EventReleaseCreate`、`EventReleaseUpdate`、`EventReleaseDelete`，事件载荷为发布对象/ID。

## 前端联动

- Store：`releaseStore` 维护发布列表、当前发布、当前发布日志、四个状态计数及 loading/error 状态；创建发布只增量更新 `unreleased`/`prereleased` 计数；删除发布会移除列表项、按状态减计数并清空 `currentRelease`。
- `releaseSettingStore` 维护工作区级与按项目缓存的标签/分类字典，提供 `tagsForProject` / `labelsForProject` 回退逻辑。
- 工作项集成：`WorkItemPropertyPanel` 中“发布”属性使用 `ReleaseSelector`，数据来自工作空间发布列表接口（含未删除的全部状态发布），多选更新工作项 `release_ids`；工作项列表返回的 `releases` 用于回显。
- 项目导航：`navigation.ts` 中项目模块与项目设置均根据 `project.release_view ?? true` 决定是否显示发布入口；项目设置功能路由配置要求 `release:view` 权限与 `release_view` 特性开关。
- 工作空间导航：工作区级“发布”入口要求 `release:view` 权限。
- 权限组件：项目设置发布特性页的开关使用 `<Permission perm="project:edit">` 包裹。

## User Stories

### US-001: 查看发布列表与状态统计
**描述：** 作为有 `release:view` 权限的用户，我希望在工作空间或项目内按状态查看发布及其数量统计。

**验收标准：**
- [ ] 进入发布列表页默认展示“未发布”Tab，4 个状态 Tab 均显示数量
- [ ] 切换 Tab 只展示对应状态发布；空列表展示空态
- [ ] 列表行展示进度圆环、名称、状态、目标日期、负责人、分类标签、版本标签
- [ ] 项目关闭 `release_view` 后，项目导航中不再出现发布入口

### US-002: 创建发布
**描述：** 作为有创建权限的成员，我希望创建一个应用级或项目级发布。

**验收标准：**
- [ ] 点击创建按钮打开弹窗，填写名称、描述、组件（必选至少一个）、目标日期、负责人、版本标签、分类标签
- [ ] 工作空间列表可选择归属项目（受权限限制的项目不可选），项目内列表锁定当前项目
- [ ] 不选组件或名称为空时无法提交
- [ ] 同作用域重名时提示“该名称已存在，请更换”
- [ ] 创建成功后列表刷新，新增发布出现在对应状态 Tab

### US-003: 编辑与快捷修改发布属性
**描述：** 作为有 `release:edit` 权限的成员，我希望修改发布的名称、描述、状态、日期、负责人、标签与组件。

**验收标准：**
- [ ] 列表行可就地修改状态、目标日期、负责人、版本标签、分类标签
- [ ] 详情页概览属性行可就地修改状态、日期、负责人、版本标签、分类标签、组件
- [ ] 更新日志 Tab 可修改发布名称并自动同步
- [ ] 编辑弹窗可修改描述、组件、项目归属等完整字段
- [ ] 无编辑权限时属性不可修改

### US-004: 删除发布
**描述：** 作为有 `release:delete` 权限的成员，我希望删除不再需要的发布。

**验收标准：**
- [ ] 列表行操作菜单提供删除
- [ ] 删除为软删除，列表不再展示该发布
- [ ] 删除后工作项详情不再显示该发布关联
- [ ] 发布详情页顶部无删除按钮（删除入口在列表页）

### US-005: 管理发布范围
**描述：** 作为有编辑权限的成员，我希望向发布添加现有工作项或新建工作项，并可移除已加入的工作项。

**验收标准：**
- [ ] 详情页“范围”Tab 可通过下拉选择“添加新工作项”或“添加现有的工作项”
- [ ] 添加现有工作项时，已加入的工作项不可见，支持搜索和跨项目（应用级发布）选择
- [ ] 项目级发布只能从所属项目选择工作项，试图加入其他项目工作项时服务端拒绝
- [ ] 工作项按状态分组展示，可展开/折叠，可打开工作项详情面板
- [ ] 行操作“从发布中移除”带确认弹窗；移除后进度重算
- [ ] 进度 = 已完成状态分组工作项数 / 工作项总数

### US-006: 编辑更新日志
**描述：** 作为发布编辑者，我希望为发布维护更新日志（图标、标题、正文）。

**验收标准：**
- [ ] 更新日志 Tab 展示图标选择器、标题文本框、富文本编辑器
- [ ] 选择 Emoji/图标后立即保存
- [ ] 正文修改后约 1.5 秒自动保存；离开页面时保存未提交内容
- [ ] 标题失焦保存并同步发布名称，最多 255 字符
- [ ] 切换发布时不串用上一条发布的日志内容

### US-007: 管理发布标签与分类标签字典
**描述：** 作为管理员，我希望分别维护工作区级和项目级的版本标签/分类标签字典。

**验收标准：**
- [ ] 工作空间设置 → 发布 可管理 workspace 级“发布Tag”与“标签”
- [ ] 项目设置 → 功能 → 发布 可管理项目级“发布Tag”与“标签”，并开关项目发布功能
- [ ] 分类标签支持名称 + 10 色调色板，默认颜色 `#6b7280` 对应色板选中项
- [ ] 支持内联新增、编辑、删除（删除前内联确认）
- [ ] 项目级字典非空时优先用于该项目发布，否则回退工作区字典

### US-008: 在工作项中关联发布
**描述：** 作为工作项编辑者，我希望在项目工作项属性面板中把工作项加入一个或多个发布。

**验收标准：**
- [ ] 工作项属性面板“发布”字段展示当前关联的发布（多选）
- [ ] 下拉支持搜索发布、按状态显示颜色圆点、“无发布”清空
- [ ] 保存后工作项更新，工作项详情返回 `releases` 回显
- [ ] 批量操作支持设置 `release_ids`（仅当前工作空间的发布）

## Business Data Model

### 1. Release（`releases`）

| 字段 | 类型 | 约束 | 业务说明 |
|------|------|------|---------|
| `id` | uuid | PK | 发布 ID |
| `workspace_id` | uuid | NOT NULL | 所属工作空间 |
| `project_id` | uuid | NULL，FK → projects(id) ON DELETE SET NULL | 归属项目；空表示应用级发布（迁移 039 新增） |
| `name` | varchar(255) | NOT NULL，作用域内唯一（未删除） | 发布名称 |
| `description` | text | NULL | 富文本描述 |
| `status` | varchar(20) | 默认 `unreleased`，CHECK 四态 | 发布状态 |
| `tag` | varchar(100) | NULL | 版本标签名 |
| `labels` | text[] | NULL | 分类标签名数组（前端按单选使用） |
| `components` | text[] | NULL | 组件 code 数组（迁移 040 由旧 `component` 单选回填） |
| `target_date` | date | NULL | 目标日期 |
| `lead_id` | uuid | NULL | 负责人 |
| `created_by` | uuid | NOT NULL | 创建人 |
| `created_at` / `updated_at` | timestamptz | 默认 now() | 时间戳 |
| `deleted_at` | timestamptz | NULL | 软删除时间 |

唯一索引：`idx_releases_unique_project(workspace_id, project_id, name) WHERE deleted_at IS NULL AND project_id IS NOT NULL`；`idx_releases_unique_app(workspace_id, name) WHERE deleted_at IS NULL AND project_id IS NULL`。
查询附带 `project_name`（LEFT JOIN projects）。

### 2. ReleaseRepoTag（`release_repo_tags`）

| 字段 | 类型 | 约束 | 业务说明 |
|------|------|------|---------|
| `id` | uuid | PK | 记录 ID |
| `release_id` | uuid | NOT NULL，FK → releases(id) ON DELETE CASCADE | 所属发布 |
| `repo_key` | text | NOT NULL，与 release_id 唯一 | 代码仓标识（优先组件 repoId，其次 repoUrl，最后 code） |
| `repo_url` | text | 默认 '' | 代码仓地址 |
| `tag` | varchar(255) | 默认 '' | 代码仓版本标签 |
| `created_at` / `updated_at` | timestamptz | 默认 now() | 时间戳 |

服务层 `normalizeRepoTags`：trim `repo_key`，空 key 跳过，同 key 后者覆盖前者。

### 3. ReleaseWorkItem（`release_work_items`）

| 字段 | 类型 | 约束 | 业务说明 |
|------|------|------|---------|
| `id` | uuid | PK | 关联 ID |
| `release_id` | uuid | NOT NULL | 发布 ID |
| `work_item_id` | uuid | NOT NULL | 工作项 ID |

唯一约束 `(release_id, work_item_id)`；添加重复忽略，移除为物理删除。

### 4. ReleaseLog（`release_logs`）

| 字段 | 类型 | 约束 | 业务说明 |
|------|------|------|---------|
| `id` | uuid | PK | 日志 ID |
| `release_id` | uuid | NOT NULL，唯一 | 所属发布（1:1） |
| `logo_props` | jsonb | NULL | 图标配置 |
| `description_html` | text | NULL | 更新日志 HTML |
| `description_json` | text | NULL | 预留 JSON |
| `created_at` / `updated_at` | timestamptz | 默认 now() | 时间戳 |

### 5. ReleaseTag（`release_tag`）

| 字段 | 类型 | 约束 | 业务说明 |
|------|------|------|---------|
| `id` | uuid | PK | 标签 ID |
| `workspace_id` | uuid | NOT NULL | 所属工作空间 |
| `project_id` | uuid | NULL（迁移 043 新增，ON DELETE CASCADE） | 空为工作区级，非空为项目级 |
| `name` | varchar(255) | NOT NULL | 标签名称 |
| `created_at` / `updated_at` | timestamptz | 默认 now() | 时间戳 |
| `deleted_at` | timestamptz | NULL | 软删除 |

### 6. ReleaseLabel（`release_labels`）

| 字段 | 类型 | 约束 | 业务说明 |
|------|------|------|---------|
| `id` | uuid | PK | 分类标签 ID |
| `workspace_id` | uuid | NOT NULL | 所属工作空间 |
| `project_id` | uuid | NULL（迁移 043 新增，ON DELETE CASCADE） | 空为工作区级，非空为项目级 |
| `name` | varchar(255) | NOT NULL | 分类标签名称 |
| `color` | varchar(7) | 默认 `#6b7280` | 颜色 hex |
| `created_at` / `updated_at` | timestamptz | 默认 now() | 时间戳 |
| `deleted_at` | timestamptz | NULL | 软删除 |

### 7. 引用模型

- Project：新增 `release_view boolean NULL DEFAULT true`（迁移 042），用于控制项目发布功能入口。
- WorkItem：返回 `releases: ReleaseRef[]`（`id`、`name`、`status`）。

## Functional Requirements

### FR-1 发布列表
- 支持按工作空间查询发布，可按 `status`、`project_id` 过滤，可按名称/描述进行大小写不敏感搜索。
- 列表按 `updated_at DESC` 排序，仅包含未删除发布，返回四个状态数量统计。
- 项目路由列表仅返回该项目发布，且创建时强制以路径 `project_id` 作为归属。

### FR-2 发布创建
- 必填名称；未传状态默认为 `unreleased`；状态非四态返回错误。
- 校验归属项目属于当前工作空间且未删除。
- 创建后自动创建空更新日志；若携带 `repo_tags` 则规范化并保存。
- 发出 `EventReleaseCreate` 事件。

### FR-3 发布更新
- 支持部分字段更新：名称、描述、状态、版本标签、分类标签、组件、代码仓版本、目标日期、负责人、项目归属。
- 状态非法返回错误；发布不存在返回 `ErrReleaseNotFound`。
- 指针字段空值可清空；描述空串不覆盖；`repo_tags` 非 nil 时全量替换。
- 返回刷新后的完整发布并发出 `EventReleaseUpdate`。

### FR-4 发布删除
- 软删除发布并发出 `EventReleaseDelete`；HTTP 返回 204。
- 删除不物理清理关联工作项，但工作项查询不再返回已删除发布。

### FR-5 发布工作项
- 支持添加（幂等、项目级发布限制仅本项目工作项）、移除、摘要查询、完整查询。
- 发布进度由已完成状态分组工作项占比计算。

### FR-6 更新日志
- 每个发布 1:1 日志，读取无日志时返回空结构（id 为 null）。
- 保存采用字段级合并更新，未传字段保留旧值。

### FR-7 标签字典
- 支持工作区级和项目级的发布标签、分类标签 CRUD。
- 项目级路由操作校验目标记录属于该项目；列表按创建时间倒序。
- 分类标签空颜色默认 `#6b7280`；更新分类标签空字段保留旧值。

### FR-8 外部组件
- 提供组件列表与组件代码仓标签代理接口，带用户 token，解析 `{code,message,data}`，`code != 200` 报错，支持跳过 TLS 校验。

### FR-9 权限
- 列表、详情、工作项/日志查询、字典读取、组件查询校验 `release:view`。
- 写入操作校验对应 `release:create/edit/delete`，支持工作空间权限与项目权限。

### FR-10 项目发布开关
- 项目 `release_view` 控制前端项目导航发布入口与项目发布路由可见性，默认开启。

## 关键错误码

| 错误码/错误 | 触发场景 | 提示信息/说明 |
|-------------|----------|---------------|
| `RELEASE_NOT_FOUND` | 发布不存在/已删除，或详情读取失败 | 取决于 handler：查询失败返回该错误码；编辑加载失败写入 `RELEASE_NOT_FOUND` |
| `RELEASE_INVALID_REQUEST` | 创建/更新/添加工作项等请求体绑定失败 | 请求参数错误 |
| `RELEASE_CREATE_FAILED` | 创建发布服务层任何错误（含重名、项目不属于工作空间、状态非法、目标日期格式错误） | 服务层错误消息 |
| `RELEASE_UPDATE_FAILED` | 更新发布服务层错误 | 服务层错误消息 |
| `RELEASE_DELETE_FAILED` | 删除发布服务层错误 | 服务层错误消息 |
| `RELEASE_LIST_FAILED` | 列表查询失败 | — |
| `RELEASE_WORK_ITEMS_FAILED` | 获取发布工作项失败 | — |
| `RELEASE_ASSIGN_FAILED` | 添加工作项失败（含工作项不属于发布项目） | — |
| `RELEASE_REMOVE_FAILED` | 移除工作项失败 | — |
| `RELEASE_LOG_FAILED` | 读取更新日志失败 | — |
| `RELEASE_LOG_SAVE_FAILED` | 保存更新日志失败 | — |
| `RELEASE_TAG_NOT_FOUND` / `RELEASE_LABEL_NOT_FOUND` | 项目级字典操作记录不属于该项目 | — |
| `RELEASE_TAG_INVALID_REQUEST` / `RELEASE_LABEL_INVALID_REQUEST` | 字典请求体不合法 | — |
| `RELEASE_TAG_LIST_FAILED` / `CREATE_FAILED` / `UPDATE_FAILED` / `DELETE_FAILED` | 版本标签字典操作失败 | — |
| `RELEASE_LABEL_LIST_FAILED` / `CREATE_FAILED` / `UPDATE_FAILED` / `DELETE_FAILED` | 分类标签字典操作失败 | — |
| `WORKSPACE_NOT_FOUND` | 创建发布时按 slug 找不到工作空间 | — |
| `COMPONENT_API_ERROR` | 外部组件接口请求失败或 `code != 200` | 返回外部 `message` 或请求失败信息 |
| `permission denied: release:create/edit/delete` | 权限不足（403） | — |

服务层错误常量：`ErrReleaseNotFound`、`ErrInvalidStatus`（`must be unreleased, prereleased, released or cancelled`）、`ErrProjectNotFound`（`project not found in this workspace`）、`ErrWorkItemsOutsideProject`；重名冲突返回 `release name already exists in this workspace`。

## API 概览

所有接口前缀 `/api/v1`。

### 发布
| 方法 | 路径 | 权限 | 说明 |
|------|------|------|------|
| GET | `/workspace/:workspace_id/releases` | `release:view` | 列表（支持 `status`、`search`、`project_id`） |
| POST | `/workspace/:workspace_id/releases` | handler 校验 `release:create` | 创建工作空间发布 |
| GET | `/workspace/:workspace_id/releases/:release_id/full-work-items` | `release:view` | 发布完整工作项（含指派人、标签） |
| GET | `/project/:project_id/releases` | `release:view` | 项目发布列表 |
| POST | `/project/:project_id/releases` | `release:create` | 项目内创建发布（路径覆盖 `project_id`） |
| GET | `/release/:release_id` | `release:view` | 发布详情 |
| PATCH | `/release/:release_id` | handler 校验 `release:edit` | 更新发布 |
| DELETE | `/release/:release_id` | handler 校验 `release:delete` | 删除发布（204） |
| GET | `/release/:release_id/work-items` | `release:view` | 发布工作项摘要 |
| POST | `/release/:release_id/work-items` | handler 校验 `release:edit` | 添加工作项 `{work_item_ids}` |
| DELETE | `/release/:release_id/work-items/:work_item_id` | handler 校验 `release:edit` | 移除工作项 |
| GET | `/release/:release_id/log` | `release:view` | 获取更新日志 |
| PUT | `/release/:release_id/log` | handler 校验 `release:edit` | 保存更新日志 |
| GET | `/workspace/:workspace_id/components` | `release:view` | 外部组件列表代理 |
| GET | `/workspace/:workspace_id/components/:component_id/tags` | `release:view` | 外部组件代码仓标签代理 |

### 发布标签/分类标签字典
| 方法 | 路径 | 权限 |
|------|------|------|
| GET | `/workspace/:workspace_id/release-tags` | `release:view` |
| POST/PATCH/DELETE | `/workspace/:workspace_id/release-tags[/:tag_id]` | `release:edit` |
| GET | `/workspace/:workspace_id/release-labels` | `release:view` |
| POST/PATCH/DELETE | `/workspace/:workspace_id/release-labels[/:label_id]` | `release:edit` |
| GET/POST/PATCH/DELETE | `/project/:project_id/release-tags[/:tag_id]` | 同上（view/edit） |
| GET/POST/PATCH/DELETE | `/project/:project_id/release-labels[/:label_id]` | 同上（view/edit） |

### 工作项侧关联发布
- 创建/更新/批量更新工作项请求支持 `release_ids`；工作项响应返回 `releases: ReleaseRef[]`。

## 验收要点

1. 发布列表四状态 Tab 与计数正确，切换状态筛选正确，项目内列表仅显示该项目发布。
2. 创建发布：重名报错提示、组件必选、项目归属按权限可选；项目内创建自动归属且只能选项目内工作项。
3. 发布状态、目标日期、负责人、版本标签、分类标签、组件的列表/详情快捷更新生效；无权限只读。
4. 更新日志：Emoji/图标保存、正文防抖自动保存、标题失焦同步发布名，切换发布不串数据。
5. 发布范围：添加现有工作项过滤已加入、搜索可用、项目锁定正确；添加新工作项默认加入当前发布；移除有确认；进度按 completed 分组计算。
6. 项目级字典增删改查生效、项目作用域校验正确；项目字典非空优先、为空回退工作区字典；设置页开关切换 `release_view` 后项目导航发布入口显隐正确。
7. 权限校验覆盖：工作空间权限、项目权限、超级管理员；无权限操作返回 403。
8. 外部组件接口失败返回 `COMPONENT_API_ERROR`，不影响发布其他功能。

## 实现现状备注

- **发布列表删除无二次确认**：行操作点击删除后直接调用删除接口，删除过程中按钮显示 loading；如需确认弹窗需另行补充。
- **项目级字典为空时回退工作区字典**：前端按 `length > 0` 判断，项目字典被清空后会自动回退到工作区字典，无法表达“项目级字典为空即不提供选项”；这是当前实现行为。
- **`repo_tags` 仅后端支持**：模型、数据库、创建/更新/详情接口均已支持代码仓版本，但前端暂无编辑 UI 与 service 方法（组件标签接口同理）。
- **发布详情更新日志未按 `canEdit` 禁用编辑器**：前端始终渲染编辑器，权限由后端接口校验兜底；无编辑权限时保存会失败。
- **发布详情面包屑跳转**：项目路径下的发布详情返回项目内发布列表，工作空间路径返回工作空间发布列表；同一发布可从两个入口访问。
- **工作项侧关联发布限制较弱**：工作项更新 `SetReleases` 与创建 `AssignToRelease` 未校验发布项目归属；只有批量更新校验发布属于工作空间，发布侧添加工作项时才强制项目级发布只能包含本项目工作项。
- **工作空间设置发布页权限口径不一致**：菜单按 `release:view` 显示，页面内 `canEdit` 取 `workspace:edit`，而后端字典写接口要求 `release:edit`；项目设置页 `canEdit` 取工作空间/项目 `release:edit`。
- **发布工作项列表状态编辑**：直接枚举项目状态列表调用工作项更新接口，不走工作流状态选择器与审批逻辑；非法状态写入会由后端工作流校验返回错误。
- **发布工作项列表工作项移除后进度重算**：前端本地按 `state_group_name === "completed"` 重新计算当前发布 `progress`；后端 `enrichRelease` 同样按 completed 分组计算。
