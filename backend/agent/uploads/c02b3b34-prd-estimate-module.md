# PRD: Estimate 估算模块

> 说明：仓库 `docs/requirement-usecases/需求文档/` 下此前没有估算模块需求文档（`需求文档全局.md` 中也未包含估算章节）。本文档基于当前前后端代码实现反向梳理、整理而成，规则、校验、接口与前端行为以现有实现为准；“实现现状备注”用于标注当前实现的边界或未提供 UI 入口的能力。

## Introduction

Estimate（估算）为项目提供一套工作项工作量/规模估算体系。每个项目最多存在一个未删除的估算体系，体系包含类型（点数 / 分类 / 时间）、自定义名称以及至少 2 个估值选项。项目可启用或停用估算体系；启用后，成员可在工作项详情、创建/编辑弹窗、列表/看板/表格视图、批量操作中为工作项设置估算值，估算变更会写入工作项活动记录。

## Goals

- 每个项目维护一套唯一的估算体系（类型 + 名称 + 估值列表）
- 支持三种估算类型：点数（points）、分类（categories）、时间（time），并提供常用模板快速创建
- 严格校验估值格式与唯一性，保证估值可读、可比较
- 支持启用/停用估算体系，未启用时工作项不允许设置估算
- 支持名称修改、估值增删改与排序、估值删除时的引用迁移或清空、估算类型切换映射
- 工作项设置估算时校验估值有效性并记录活动历史
- 前端提供设置页、配置弹窗、估算选择器，并在估算不可用或未启用时优雅降级（隐藏列/不渲染选择器）

## 范围与边界

**范围内：**
- 项目估算体系的创建、查询、更新、启用/停用、删除（后端 API 支持删除）
- 三种估算类型及其估值校验、标准化、去重
- 估值引用计数（被当前项目未删除工作项引用的数量）
- 删除估值时的迁移（`value_migrations`）与清空（映射到 `null`）
- 更改估算类型时旧估值到新类型估值的映射
- 工作项创建、更新、批量更新时设置/清除估算并记录活动
- 工作项导出包含 `estimate` 列
- 设置页 UI（空态、加载态、错误重试、启用开关、估值列表、编辑弹窗）
- 估算选择器（工作项属性面板、创建/编辑弹窗、批量操作栏、列表/看板/表格单元格）

**范围外 / 当前实现未提供：**
- 前端删除估算体系的 API 方法与 UI 入口：后端 `DELETE /api/v1/project/:project_id/estimates/:estimate_id?clear_estimates=true` 已实现并支持引用时强制清空，但前端 `EstimateService` 未封装 delete，设置页无删除按钮
- 工作项导入支持估算列：当前导入逻辑未处理估算字段（仅导出包含 `estimate`）
- 跨项目共享估算体系：估算体系按项目隔离
- 估算体系支持多套并存：数据库唯一索引限制每个项目最多一个未删除体系

## 角色与权限

| 接口/页面 | 权限要求 |
|-----------|----------|
| `GET /api/v1/project/:project_id/estimates` | `project:detail_view` |
| `POST /api/v1/project/:project_id/estimates` | `project:edit` |
| `PATCH /api/v1/project/:project_id/estimates/:estimate_id` | `project:edit` |
| `DELETE /api/v1/project/:project_id/estimates/:estimate_id` | `project:edit` |
| 项目设置侧边栏“估算”菜单 | `project:detail_view` |
| 设置页“添加估算系统”按钮、启用开关、编辑按钮 | 前端 `<Permission perm="project:edit">` 控制 |

工作项设置估算不单独设权限，跟随工作项创建/更新/批量更新接口本身的项目权限与工作流/状态写入校验（`CheckStateWrite` 等）。

## 核心概念与规则

### 1. 估算体系与启用状态

- 每个项目最多一个未删除的估算体系，数据库通过唯一索引 `(project_id) WHERE deleted_at IS NULL` 保证；重复创建捕获 PostgreSQL `23505` 返回 `ESTIMATE_SYSTEM_EXISTS`。
- 项目通过 `projects.estimate_id` 指向当前启用的估算体系。接口返回的 `enabled` 字段由 `COALESCE(p.estimate_id = pe.id, false)` 计算，并非独立布尔列。
- 启用/停用通过更新接口传 `enabled: true | false`：
  - `enabled: true` 时要求最终估值数量至少 2 个（更新时若同时修改估值，按最终估值集统计），否则返回 `ESTIMATE_VALUES_INVALID`（服务层 `ErrEstimateValuesInvalid` / repo `ErrEstimateValuesTooFew`）；启用时设置 `projects.estimate_id = estimateID`。
  - `enabled: false` 时若 `projects.estimate_id` 等于该估算 ID 则置空。
- 创建估算体系时默认不启用（除非更新接口另传 `enabled: true`），项目启用后再设置 `projects.estimate_id`。
- 查询接口在项目无估算体系时返回 `data: null`（`GetByProject` 对 `pgx.ErrNoRows` 返回 nil, nil）。
- 更新只传 `enabled` 不传 `values` 时，按当前估值数量校验启用前提。

### 2. 估算类型

| 类型值 | 前端展示名 | 默认名称 | 说明 |
|--------|-----------|----------|------|
| `points` | 点数 | 点数 | 数值点数 |
| `categories` | 分类 | 分类 | 分类标签（如 T 恤尺码） |
| `time` | 时间 | 时间 | 时间时长（小时/分钟） |

- 类型非法（创建或更新传入未知类型）按 `ESTIMATE_VALUES_INVALID` 处理。
- 估算名称规则：
  - `NormalizeEstimateName`：去除首尾空格；空字符串使用对应类型默认名称（“点数”/“分类”/“时间”）。
  - 名称长度按 UTF-8 rune 计算，超过 100 返回 `ESTIMATE_NAME_INVALID`（提示“名称不能超过 100 个字符”）。
  - 数据库 `project_estimates.name` 为 `varchar(100) NOT NULL DEFAULT ''`。
- 修改类型时若未同时提交 `values`，返回 `ESTIMATE_VALUES_INVALID`，必须同时给出新类型的估值列表。
- 前端更改类型时若名称等于旧类型默认名（如“点数”），自动改为新类型默认名（如“分类”）；自定义名称保持不变。

### 3. 估值与校验规则

- 至少 2 个估值，不足返回 `ESTIMATE_VALUES_INVALID`。
- 估值按类型标准化后不可重复（`seenValues` 去重），重复返回 `ESTIMATE_VALUES_INVALID`。
- 估值列表输入中的 `id` 不可重复出现（`seenIDs`）。
- 各类型格式：

**点数（points）：**
- 去除首尾空格后非空；
- 必须全为数字；
- 数值范围 1–999 的整数；
- 标准化为无前导零的十进制字符串（如 `007` → `7`）。

**分类（categories）：**
- 去除首尾空格后非空；
- 长度 1–50 个字符（按 rune 计）。

**时间（time）：**
- 支持格式：`Xh`、`Xh Ym`、`Xm`（正则 `^(\d+)\s*h$`、`^(\d+)\s*h\s*(\d+)\s*m$`、`^(\d+)\s*m$`，允许数字与单位间空白）；
- 分钟数必须在 0–59 之间；
- 总时长必须 > 0 且 ≤ 999 小时（`999 * 60` 分钟）；
- 标准化输出：
  - 整小时：`Nh`（如 `2h`）；
  - 超过 60 分钟且有零头：`Nh Mm`（如 `5h 30m`）；
  - 不足 60 分钟：`Mm`（如 `45m`）。
- 前端时间输入使用小时/分钟两个输入框，校验错误包括“时长必须大于 0”“分钟必须在 0–59 之间”“时长不能超过 999 小时”。

- 前端校验错误文案：点数“估点数必须是 1–999 的整数”；分类“分类不能为空”“分类不能超过 50 个字符”；重复“估值不能重复”；名称“名称不能为空”“名称不能超过 100 个字符”。

### 4. 估值引用计数与删除迁移

- 估值返回字段 `reference_count`：当前项目下未删除工作项中 `estimate_value_id = ev.id` 的数量（查询子查询实时统计）。
- 更新估算体系（`PATCH`）时：
  - 请求中带 `id` 的估值项必须属于当前体系，否则 `ESTIMATE_VALUES_INVALID`。
  - `values` 为 `nil` 时不允许携带 `value_migrations`。
  - 未出现在新列表中的旧估值视为“被删除”（`Removed`）。
  - `value_migrations` 的 key 必须是被删除的估值 ID，否则 `ESTIMATE_VALUES_INVALID`。
  - `value_migrations` 的目标值（`string | null`）若非空，必须是本次最终保留或新增的估值 ID，否则 `ESTIMATE_VALUE_INVALID`。
  - 被删除的估值若仍被工作项引用，必须提供迁移映射；未提供迁移的引用数合计 > 0 返回 `ESTIMATE_VALUE_IN_USE`，并附带 `reference_count`。
  - 未被引用的估值可直接删除。
  - 迁移目标为 `null` 表示清空相关工作项的估算（`estimate_value_id = NULL`）。
- 迁移执行（事务）：
  - 对每个迁移源，查询引用它的工作项及旧估值文本；
  - 目标非空：将工作项 `estimate_value_id` 更新为目标估值 ID，活动 `verb = updated`，`field = estimate_<新类型>`（`points`/`categories`/`time` → `estimate_points`/`estimate_categories`/`estimate_time`），`old_value` 为旧估值文本，`new_value` 为目标估值文本；
  - 目标为空：将 `estimate_value_id = NULL`，`verb = removed`，`field = estimate_<原类型>`，`old_value` 为旧文本，`new_value = ''`；
  - 返回 `migrated_count`（受影响工作项数量）。
- 更新实现细节：事务内 `SELECT ... FOR UPDATE` 锁定估算体系；先软删除被移除的估值；把所有估值 `key` 取负后按本次列表顺序重新赋 `key = 1..n`；带 `id` 的现有估值更新（value/updated_at），无 `id` 的新增插入；最后执行迁移。
- 估值列表按 `key` 升序返回；`key` 由服务层规划为输入顺序 `1..n`，支持前端拖拽排序。

### 5. 删除估算体系（后端能力）

- 接口：`DELETE /api/v1/project/:project_id/estimates/:estimate_id`，query 支持 `clear_estimates=true`。
- 逻辑：
  - 事务内锁定估算体系；统计被未删除工作项引用的数量。
  - 若存在引用且 `clear_estimates` 不为 `true`：返回 `ESTIMATE_IN_USE` 并附带 `reference_count`（提示“估算体系正在被工作项使用”）。
  - 若 `clear_estimates=true`：查询受影响工作项与旧估值文本，批量将 `estimate_value_id = NULL`，逐工作项写入活动（`verb = removed`，`field = estimate_<type>`，`old_value` 旧文本，`new_value = ''`），记录 `cleared_count`。
  - 软删除所有估值与估算体系；若 `projects.estimate_id` 等于该体系则清空。
  - 成功响应 `{ cleared_count: number }`。
- 前端暂未暴露该接口。

### 6. 修改估算类型

- 必须同时提交 `values`，所有旧估值需给出对应新类型值；带 `id` 的估值必须属于当前体系。
- 服务层校验新类型与最终估值合法性，执行时保留估值 ID 并更新 `key`、`value`，因此原有工作项与估值的引用关系保留。
- 前端 `change-type` 流程：
  - 展示当前类型，选择新类型（未选择时映射区显示“请选择新的估算类型”，更新按钮禁用）；
  - 每个旧估值一行映射输入：时间类型为 Hours/Minutes 双输入，其余类型为单输入框；
  - 校验每条映射必填（“请填写新类型的值”）且标准化后不重复；
  - 若旧名称等于旧类型默认名则自动替换为新类型默认名，否则保留自定义名称；
  - 调用 `PATCH` 提交 `{ name, type: newType, values: [{ id, value }] }`；若类型未变仅修改映射也可提交。

### 7. 工作项估算设置

- 工作项模型字段 `estimate_value_id`（uuid，可空）；查询通过 `LEFT JOIN estimate_values ev ON ev.id = wi.estimate_value_id AND ev.deleted_at IS NULL` 返回 `estimate_value_id` 与 `estimate_value`（文本）。
- 校验：`GetEstimateValueStatus(ctx, projectID, valueID)` 返回估算类型与状态：
  - `EstimateLookupNotEnabled`：项目未启用估算或 `projects.estimate_id` 未指向该估值所属体系；
  - `EstimateLookupInvalid`：找不到该估值的活动记录；
  - `EstimateLookupOK`：可用。
- `CanSetEstimate(projectEnabled, valueBelongsToActive)`：
  - 项目未启用 → `ErrEstimateNotEnabled`（`ESTIMATE_NOT_ENABLED`，“项目未启用估算”）；
  - 估值无效或不属于当前启用体系 → `ErrEstimateValueInvalid`（`ESTIMATE_VALUE_INVALID`，“估值无效”）。
- 创建工项：
  - `req.EstimateValueID != ""` 时先校验 UUID 合法，再查状态并 `CanSetEstimate`，通过后写入 `estimate_value_id`；
  - 创建活动仍只记录 `created`，不单独写估算活动。
- 更新工作项：
  - `req.EstimateValueID != nil`：空字符串表示清空；非空按同上规则校验 UUID 与状态。
  - 更新后对比旧/新估值文本，发生变化时写入活动：`field` 为 `estimate_<类型>`（设置新值时取新估值类型；清空时取旧估值类型），`old_value` 旧文本，`new_value` 新文本（清空为空串）。
- 批量更新：
  - 支持批量设置或清空 `estimate_value_id`（repository `BulkUpdate` 中 `nil` 不修改，空字符串清空）；
  - 非空值执行状态校验与 `CanSetEstimate`；活动名称记录批量字段 `estimate_value_id` 与文本，清空使用 `verb = bulk_removed`，设置使用批量更新动词；
  - 批量更新响应/活动展示复用 `bulkActivityNames.EstimateField` / `EstimateText`。
- 工作项导出：
  - 导出 SQL 左连接 `estimate_values`（未删除）取 `COALESCE(ev.value, '') AS estimate`；
  - 导出列包含 `"estimate"`（位于 `archived_at` 与 `labels` 之间）。
- 工作项导入：当前未处理估算列（导入模板/解析不含估算）。
- 工作项前端类型/展示：
  - `IssuePeekOverview` 活动文案：`field === "estimate"` 或以 `estimate_` 开头时按 `verb` 展示“将估算从「旧」改为「新」”“将估算设置为「新」”“清除了估算（原为「旧」）”等；
  - `workitem.store` 在更新响应包含 `estimate_value_id` 且为空时同步把 `estimate_value_id`、`estimate_value` 置为空串；
  - 工作项列表的 `estimate` 列依赖项目估算是否可用动态隐藏（见前端联动）。

### 8. 估算模板

创建估算体系步骤 1 提供模板选择（选择模板后预填名称，名称取类型默认名，进入步骤 2）：

| 类型 | 模板名称 | 估值 |
|------|----------|------|
| points | Linear | `1, 2, 3, 4, 5, 6, 7, 8, 9` |
| points | Fibonacci | `1, 2, 3, 5, 8, 13, 21, 34, 55` |
| points | Squares | `1, 4, 9, 16, 25, 36, 49, 64, 81` |
| categories | T 恤尺码 | `XS, S, M, L, XL` |
| categories | 由易到难 | `简单, 中等, 困难` |
| time | 小时 | `1h, 2h, 3h, 4h, 5h 30m, 6h 30m` |

同时提供“从头开始”自定义入口（空估值列表）。

## 前端联动

### 1. 估算设置页（`routes/project-settings-estimates.tsx`）

- 入口：项目设置 → 工作结构 → 估算（`perm: project:detail_view`）。
- 初始化调用 `estimateStore.refresh(projectId)`。
- 状态：
  - `system === undefined && !failed`：显示“加载中...”；
  - `failed`：显示错误信息与“重试”按钮；
  - `system === null && !failed`：空态（图标 + “暂无估算” + 说明 + 受 `project:edit` 控制的“添加估算系统”按钮）；
  - 有体系：展示“启用估算”卡片（Switch，`project:edit` 控制，保存中禁用；调用 `service.update(projectId, system.id, { enabled: !system.enabled })`，成功后 `estimateStore.setSystem`，失败 toast 后端 message 或“保存失败，请稍后重试”）；“估算列表”下展示名称、类型标签（点数/分类/时间）、估值 Badge 列表与铅笔编辑按钮（`project:edit`）。
- `EstimateSystemDialog` 保存成功后 `estimateStore.setSystem(projectId, saved)` 并关闭。

### 2. 估算体系配置弹窗（`components/project/EstimateSystemDialog.tsx`）

- 模式：`create`（两步：选择类型/模板 → 填写名称与估值）、`menu`、`edit-values`、`change-type`。
- 创建：
  - 步骤 1 选择估算类型（RadioGroup：点数/分类/时间），展示对应类型模板按钮与“从头开始”；
  - 步骤 2 名称输入框 + 估值行 + 添加行（Enter 或按钮添加）；不足 2 个时提示“至少添加 2 个估值”，创建按钮禁用；创建时行删除仅在估值多于 2 个时可用；
  - 提交 `service.create(projectId, { name, type, values: rows.map(({value})) })`（不传估值 id）。
- 编辑估值（`edit-values`）：
  - 可修改名称、编辑估值值、拖拽排序（仅编辑模式行有拖拽手柄）、添加估值；
  - 每行右侧显示引用情况：`{N} 个工作项使用` 或“未使用”；
  - 删除估值流程：
    - 标记待删除行；若 `reference_count > 0`，显示“Mark as →”迁移目标下拉：`None`（清空）或当前其他未删除估值（`values.filter(item => item.id && item.id !== row.id && !item.deleting)`）；
    - 确认文案按场景：“删除估值「label」后将无法恢复，是否继续？”（未引用）/“删除估值「label」，并将使用它的 N 个工作项的估算清空。是否继续？”（引用且选 None）/“删除估值「label」，并将使用它的 N 个工作项的估算改为「targetLabel」。是否继续？”（引用且选目标）；
    - 确认按钮禁用条件：提交中、删除后剩余估值 < 2（提示“至少保留 2 个估值”）、被引用但未选择迁移目标（提示“请选择迁移目标”）；
    - 确认后写入 `value_migrations`（被删 id → 目标 id 或 null），移除该行并清除其他行指向该行的迁移目标；取消删除恢复行状态；
  - 底部“完成”按钮禁用条件：估值少于 2 个、存在待删除未确认行、提交中；
  - 保存提交 `{ name, type: system.type, values: [{ id?, value }], value_migrations }`。
- 更改估算类型（`change-type`）：见第 6 节。
- 错误展示：提交失败在弹窗顶部 `role="alert"` 区域显示后端 message 或“保存失败，请稍后重试”。

### 3. 估算 Store（`stores/estimate.store.ts`）

- 按项目缓存 `{ system, loaded, failed, error, toastShown }`；
- `getSystem(projectId)`：已加载返回 `system`（无体系为 `null`），未加载返回 `undefined`；
- `fetch(projectId)`：已加载或已失败时直接返回不自动重试；并发请求合并（`pending` 去重）；失败时记录错误消息（优先 `response.data.message`，否则“加载估算体系失败”），首次失败 toast 一次并置 `toastShown`；
- `refresh(projectId)` 强制重新加载；`setSystem(projectId, system)` 更新缓存并保留 `toastShown`；
- 辅助判断：`isLoaded`、`isEnabled`（`loaded && system?.enabled === true`）、`hasFailed`、`getError`。

### 4. 估算选择器（`components/common/EstimateSelector.tsx`）

- 挂载时调用 `estimateStore.fetch(projectId)`；若 `!system || !isEnabled(projectId)` 直接返回 `null`（不渲染）。
- 显示：优先在 `system.values` 中匹配 `selectedId` 的文本，其次使用 `displayValue`（工作项返回的 `estimate_value`），最后显示“无估算”。
- 下拉：顶部搜索框（“搜索估算...”，按估值文本大小写不敏感子串过滤）；固定“无估算”选项（搜索为空或搜索词包含于“无估算”时显示）；无匹配显示“无匹配估算”。
- 交互模式：
  - 受控模式（传 `onChange`）：选中后直接调用 `onChange(nextId)` 并 `onUpdated?.()`，由父组件保存；
  - 非受控模式（传 `workItemId`）：乐观更新 `optimisticValue`，调用 `workItemStore.updateWorkItem(projectId, workItemId, { estimate_value_id: nextId })`；失败回滚并 toast（后端 message 或“更新估算失败”）；成功后 `onUpdated?.()`。
- 禁用态不可选；`iconOnly` 时 tooltip 显示“估算: {值} / 无”。

### 5. 工作项集成点

- **工作项属性面板** `WorkItemPropertyPanel`：预取 `estimateStore.fetch(item.project_id)`，在 `estimateStore.isEnabled(item.project_id)` 时渲染“估算”属性行与 `EstimateSelector`；更新成功后刷新活动并通知父级。
- **工作项创建/编辑弹窗** `WorkItemCreateModal`：估算初始值取 `editItem?.estimate_value_id || ""`；创建请求在非空时携带 `estimate_value_id`；编辑请求仅在值发生变化时携带；位置在标签选择器后、日期选择器前。
- **批量操作栏** `BulkOperationsBar`：预取估算体系；当 `estimateStore.isEnabled(projectId)` 时渲染 `EstimateSelector`，受控写入 `pending.estimate_value_id`，随批量更新提交。
- **列表/看板/表格/列表块**：`IssueListShell` 预取估算；`estimateUnavailable = hasFailed(projectId) || (isLoaded && !isEnabled)` 时在渲染列中隐藏 `estimate` 列，但不修改用户保存的 `visibleColumns` 配置（切回可用项目自动恢复）；`KanbanView`、`SpreadsheetView`、`ListBlock` 在列可见时渲染 `EstimateSelector`（非受控模式，传 `workItemId`、`value`、`displayValue`）。
- **工作项详情侧滑** `IssuePeekOverview`：预取估算；活动格式化支持 `estimate` / `estimate_*` 字段的估算变更文案。
- **工作项 Store**：更新响应中若 `estimate_value_id` 为空，清空本地 `estimate_value_id` 与 `estimate_value`。

## User Stories

### US-001: 创建项目估算体系
**描述：** 作为项目管理员，我希望为项目创建一套估算体系，可选择常用模板或从头配置。

**验收标准：**
- [ ] 项目设置 → 估算，无体系时展示空态与“添加估算系统”按钮（有 `project:edit` 权限可见）
- [ ] 弹窗步骤 1 可选择点数/分类/时间三种类型，展示对应模板
- [ ] 选择模板后预填名称与模板估值进入步骤 2；选择“从头开始”为空估值列表
- [ ] 步骤 2 可修改名称、增删估值；估值少于 2 个时无法创建并提示
- [ ] 估值格式校验与重复校验生效
- [ ] 创建成功后设置页展示体系名称、类型与估值列表

### US-002: 启用/停用估算
**描述：** 作为项目管理员，我希望控制项目是否启用估算。

**验收标准：**
- [ ] 设置页展示“启用估算”开关；无 `project:edit` 权限不可操作
- [ ] 启用后工作项属性面板/列表/创建弹窗出现估算选择器与估算列
- [ ] 停用后工作项不再展示估算选择器，估算列自动隐藏但不清空列配置
- [ ] 估值不足 2 个时启用失败并提示错误

### US-003: 编辑估算名称、估值与排序
**描述：** 作为项目管理员，我希望修改估算体系名称、增删改估值并调整顺序。

**验收标准：**
- [ ] 点击编辑进入菜单，选择“添加、更新或删除估算”进入编辑页
- [ ] 可修改名称、估值文本，支持拖拽排序与添加估值
- [ ] 每行显示被工作项引用数量或“未使用”
- [ ] 保存后工作项中使用的估值展示同步更新（按 ID 保持引用）
- [ ] 估值至少保留 2 个

### US-004: 删除被使用的估值并迁移/清空
**描述：** 作为项目管理员，我希望删除估值时能安全处理正在使用它的工作项。

**验收标准：**
- [ ] 删除被引用估值时必须选择迁移目标：None（清空）或其他估值
- [ ] 确认文案准确展示影响的工作项数量与目标
- [ ] 确认后保存成功，相关工作项估算被更新或清空，并产生工作项活动记录
- [ ] 删除未被引用估值可直接删除
- [ ] 删除后剩余估值不得少于 2 个；存在待删除未确认行时不可完成保存

### US-005: 更改估算类型
**描述：** 作为项目管理员，我希望把点数体系改为分类体系（或反之）时完成旧值到新值的映射。

**验收标准：**
- [ ] 菜单选择“更改估算类型”，选择新类型后为每个旧估值填写对应新值
- [ ] 时间类型按小时/分钟输入，其余按文本输入
- [ ] 映射必填且不可重复，不完整时更新按钮禁用
- [ ] 名称等于旧类型默认名时自动改为新类型默认名，自定义名称保留
- [ ] 保存后保留原估值 ID，工作项引用关系不丢失

### US-006: 为工作项设置/修改/清除估算
**描述：** 作为项目成员，我希望在工作项中设置或修改估算值。

**验收标准：**
- [ ] 项目启用估算后，工作项属性面板显示估算字段，点击弹出估算选择器
- [ ] 支持搜索估值、选择“无估算”清空、乐观更新与失败回滚提示
- [ ] 工作项创建弹窗可选择估算；编辑弹窗仅在修改时提交估算字段
- [ ] 列表/看板/表格中可直接修改估算
- [ ] 批量操作栏支持批量设置/清除估算
- [ ] 工作项活动记录展示估算变更文案

### US-007: 导出包含估算的工作项
**描述：** 作为项目成员，我希望导出工作项时包含估算列。

**验收标准：**
- [ ] 工作项导出 CSV/XLSX 包含 `estimate` 列，值为估值文本（未设置为空）
- [ ] 估算被软删除或未设置时导出为空

### US-008: 服务端校验非法估算设置
**描述：** 作为系统，我希望拒绝未启用或无效估算值的写入。

**验收标准：**
- [ ] 项目未启用估算时设置任何估值返回 `ESTIMATE_NOT_ENABLED`
- [ ] 估值不存在或不属于当前启用体系时返回 `ESTIMATE_VALUE_INVALID`
- [ ] 批量更新同样执行校验

## Business Data Model

### 1. EstimateSystem（`project_estimates`）

| 字段 | 类型 | 约束 | 业务说明 |
|------|------|------|---------|
| `id` | uuid | PK | 估算体系 ID |
| `project_id` | uuid | NOT NULL | 所属项目 |
| `name` | varchar(100) | NOT NULL，默认 '' | 名称（空时服务层规范为类型默认名） |
| `type` | varchar(20) | NOT NULL，CHECK `points`/`categories`/`time` | 估算类型 |
| `created_by` | varchar(36) | NOT NULL | 创建人 |
| `created_at` / `updated_at` | timestamptz | 默认 now() | 时间戳 |
| `deleted_at` | timestamptz | NULL | 软删除时间 |

唯一索引：`idx_project_estimates_unique (project_id) WHERE deleted_at IS NULL`。

接口返回模型：`id`、`project_id`、`name`、`type`、`enabled`（由 `projects.estimate_id` 计算）、`values`、`created_at`、`updated_at`。

### 2. EstimateValue（`estimate_values`）

| 字段 | 类型 | 约束 | 业务说明 |
|------|------|------|---------|
| `id` | uuid | PK | 估值 ID |
| `estimate_id` | uuid | NOT NULL | 所属估算体系 |
| `key` | int4 | NOT NULL，与 estimate_id 在未删除范围内唯一 | 排序键（1..n） |
| `value` | varchar(100) | NOT NULL | 标准化后的估值文本 |
| `created_at` / `updated_at` | timestamptz | 默认 now() | 时间戳 |
| `deleted_at` | timestamptz | NULL | 软删除时间 |

唯一索引：`idx_estimate_values_key (estimate_id, key) WHERE deleted_at IS NULL`。

接口返回模型：`id`、`key`、`value`、`reference_count`（项目内未删除工作项引用数）。

### 3. Project 扩展字段

| 字段 | 类型 | 说明 |
|------|------|------|
| `estimate_id` | uuid NULL | 当前启用的估算体系 ID |

### 4. WorkItem 扩展字段

| 字段 | 类型 | 说明 |
|------|------|------|
| `estimate_value_id` | uuid NULL | 工作项估算值 ID |

索引：`idx_work_items_estimate (estimate_value_id) WHERE estimate_value_id IS NOT NULL AND deleted_at IS NULL`。

### 5. WorkItemActivity 估算相关字段值

| 场景 | `verb` | `field` | `old_value` | `new_value` |
|------|--------|---------|-------------|-------------|
| 设置/修改估算 | `updated` | `estimate_<type>` | 旧估值文本（可空） | 新估值文本 |
| 清空估算 | `removed` | `estimate_<type>` | 旧估值文本 | `''` |
| 删除估值并迁移（目标非空） | `updated` | `estimate_<新类型>` | 旧估值文本 | 目标文本 |
| 删除估值迁移到 null | `removed` | `estimate_<原类型>` | 旧估值文本 | `''` |
| 删除估算体系并清除 | `removed` | `estimate_<type>` | 旧估值文本 | `''` |
| 批量清空 | `bulk_removed` | `estimate_value_id` | 旧文本 | `''` |

## Functional Requirements

### FR-1 查询估算体系
- 按项目查询当前未删除估算体系及启用状态；无体系返回 `null`。
- 估值按 `key` 排序，并实时计算每个估值的引用数。

### FR-2 创建估算体系
- 请求不允许携带估值 `id`（`v.ID != ""` 返回 `ESTIMATE_VALUES_INVALID`）。
- 校验类型、估值数量 ≥ 2、格式、去重。
- 名称规范化：trim，空使用默认名，rune 长度 > 100 返回 `ESTIMATE_NAME_INVALID`。
- 每项目仅允许一个未删除体系，冲突返回 `ESTIMATE_SYSTEM_EXISTS`；创建后不自动启用。

### FR-3 更新估算体系
- 可修改名称、类型、估值列表、迁移映射、启用状态。
- 修改类型必须同时提供 `values`；无 `values` 时不允许 `value_migrations`。
- 删除被引用估值必须有迁移，否则返回 `ESTIMATE_VALUE_IN_USE` 及 `reference_count`。
- 迁移目标必须属于最终估值集合或 null，否则 `ESTIMATE_VALUE_INVALID`。
- 启用时最终估值数量必须 ≥ 2。
- 返回最新体系及 `migrated_count`。

### FR-4 删除估算体系
- 存在工作项引用且未传 `clear_estimates=true` 返回 `ESTIMATE_IN_USE` 及 `reference_count`。
- `clear_estimates=true` 时清空相关工作项估算、写入活动、软删除体系与估值、清空项目 `estimate_id`，返回 `cleared_count`。

### FR-5 估值校验与标准化
- 点数：1–999 整数，去前导零。
- 分类：1–50 字符。
- 时间：`Xh` / `Xh Ym` / `Xm`，分钟 0–59，总时长 (0, 999h]，标准化为 `Nh` / `Nh Mm` / `Mm`。
- 至少 2 个估值且标准化后不重复；ID 不重复。

### FR-6 工作项估算关联
- 创建、更新、批量更新工作项时校验项目启用状态与估值有效性。
- 空值/空字符串表示清空估算；批量更新 `nil` 不修改。
- 变更写入工作项活动；工作项返回 `estimate_value_id`、`estimate_value`。
- 工作项导出包含 `estimate` 列。

### FR-7 前端估算体系管理
- 设置页支持加载/失败重试/空态/体系展示/启用开关/打开编辑弹窗。
- 配置弹窗支持模板创建、两步创建、编辑值（拖拽排序、删除与迁移）、更改类型映射。
- 失败信息展示后端 message。

### FR-8 前端工作项集成
- 估算选择器仅项目启用且体系已加载时渲染；支持搜索、清空、乐观更新回滚。
- 列表/看板/表格/批量操作/创建编辑弹窗/属性面板均接入估算选择器。
- 估算体系加载失败或未启用时隐藏估算列且不破坏用户列配置；失败不自动无限重试，仅首次失败 toast。

## 关键错误码

| 错误码 | 触发场景 | 消息/详情 |
|--------|----------|-----------|
| `ESTIMATE_SYSTEM_EXISTS` | 项目已存在未删除估算体系时创建 | “项目已存在估算体系” |
| `ESTIMATE_VALUES_INVALID` | 请求绑定失败、估值数量 < 2、格式非法、重复、类型非法、修改类型未传值、非法迁移映射、无 values 却传 migrations | “请求内容不合法”（绑定失败）或“估值不合法” |
| `ESTIMATE_NAME_INVALID` | 名称超过 100 字符 | “名称不能超过 100 个字符” |
| `ESTIMATE_VALUE_INVALID` | 迁移目标非法，或工作项设置无效估值 | “估值无效” |
| `ESTIMATE_VALUE_IN_USE` | 更新时删除仍被引用且未迁移的估值 | “估值正在被工作项使用，请先迁移或清除”，详情 `{ reference_count }` |
| `ESTIMATE_IN_USE` | 删除估算体系时仍被工作项引用且未传 `clear_estimates=true` | “估算体系正在被工作项使用”，详情 `{ reference_count }` |
| `ESTIMATE_NOT_ENABLED` | 工作项设置估算但项目未启用估算 | “项目未启用估算” |
| `ESTIMATE_NOT_FOUND` | 更新的估算体系不存在/不属于该项目 | “估算体系不存在” |
| `ESTIMATE_OPERATION_FAILED` | 其他未映射错误 | 默认失败提示 |

服务层错误常量：`ErrEstimateSystemExists`、`ErrEstimateValuesInvalid`、`ErrEstimateNameInvalid`、`ErrEstimateValueInvalid`、`ErrEstimateValueInUse`（`EstimateValueInUseError{Count}`）、`ErrEstimateInUse`（`EstimateInUseError{Count}`）、`ErrEstimateNotEnabled`、`ErrEstimateNotFound`。

## API 概览

所有接口前缀 `/api/v1`。

| 方法 | 路径 | 权限 | 说明 |
|------|------|------|------|
| GET | `/project/:project_id/estimates` | `project:detail_view` | 获取项目估算体系，无体系 `data: null` |
| POST | `/project/:project_id/estimates` | `project:edit` | 创建估算体系 `{ name?, type, values: [{value}] }` |
| PATCH | `/project/:project_id/estimates/:estimate_id` | `project:edit` | 更新 `{ name?, type?, values?, value_migrations?, enabled? }`，返回 `EstimateMutationResult`（含 `migrated_count`） |
| DELETE | `/project/:project_id/estimates/:estimate_id?clear_estimates=true` | `project:edit` | 删除估算体系，返回 `{ cleared_count }`（前端暂未使用） |

工作项接口估算字段：
- 创建/更新/批量更新请求可带 `estimate_value_id`；
- 工作项响应包含 `estimate_value_id` 与 `estimate_value`；
- 错误沿用工作项接口结构，错误码 `ESTIMATE_NOT_ENABLED` / `ESTIMATE_VALUE_INVALID`。

## 验收要点

1. 创建：模板预填与自定义、类型切换、名称/估值校验、少于 2 个估值拦截、重复估值拦截。
2. 启用/停用：启用后工作项各处出现估算入口，停用后入口消失、列表估算列隐藏且用户列配置不被改写；估值不足 2 个启用失败。
3. 编辑：名称/估值/顺序修改保存后引用保持；删除被引用估值必须选迁移目标或清空，保存后工作项估算与活动正确；删除未引用估值可直接删除；剩余估值不能少于 2 个。
4. 类型切换：映射必填且不重复，默认名称自动切换、自定义名称保留，估值 ID 与引用关系保持。
5. 工作项设置：创建、编辑、详情面板、列表/看板/表格、批量操作均可设置/清除估算；无效或未启用时后端返回对应错误；活动记录文案正确。
6. 缓存/降级：估算体系加载失败只 toast 一次且支持设置页重试；未启用/失败时选择器不渲染。
7. 导出：工作项导出包含 `estimate` 列且值正确。
8. 删除能力：后端删除接口带与不带 `clear_estimates` 的行为符合上述规则。

## 实现现状备注

- **前端无删除估算体系入口**：`EstimateService` 仅有 get/create/update；设置页与弹窗均无删除按钮与清空确认流程。后端删除接口及 `clear_estimates` 能力已实现，文档已按后端能力记录。
- **工作项导入不支持估算**：仅导出包含 `estimate` 列，导入流程未解析估算字段。
- **估算列隐藏策略**：`IssueListShell` 仅在渲染层隐藏 `estimate` 列，不修改用户保存的 `visibleColumns`；其他视图（看板/表格/列表块）依据 `isColumnVisible("estimate")` 与选择器自身“未启用不渲染”逻辑降级。
- **工作项创建不写估算活动**：创建时携带 `estimate_value_id` 仅保存值，活动只记录“创建了此工作项”；后续更新/迁移/清空/删除体系清除会写估算活动。
- **批量更新估算活动**：批量清空使用 `bulk_removed`，设置/修改使用批量更新动词并记录 `estimate_value_id` 字段与文本。
- **项目级唯一性**：每个项目最多一个未删除估算体系，删除（软删除）后服务端允许重新创建新体系（前端暂无删除入口）。
- **启用状态与体系唯一键**：`enabled` 以 `projects.estimate_id = 估算体系 ID` 计算；若项目 `estimate_id` 指向已删除或不匹配体系，接口仍返回当前未删除体系但 `enabled = false`。
