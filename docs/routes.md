# 前端路由契约

目标：每一个能打开的页面/tab 都有一个可直接访问、刷新不丢、可分享的 URL。
URL 只表达「当前在哪一页」；「打开过哪些 tab」仍由 `sessionStorage`（`reintest:pages:<projectId>`）保存。

## 顶层页面

| URL | 页面 | 备注 |
| --- | --- | --- |
| `/` | 首页 HomePage | `/home` 旧链接 302 到 `/` |
| `/projects` | 项目列表 | `/projects/new` 重定向到 `/projects` |
| `/get-started` | 开始使用 | |
| `/test-lists` | 测试列表 | |
| `/test-lists/:listId` | 测试列表详情 | |
| `/test-schedules` | 测试计划 | |
| `/settings/:tab` | 设置 | tab: general / agents / members / usage / integrations / apiKeys；`/settings?tab=x` 旧链接重定向 |
| `/profile` | 个人资料 | |
| `/activity` | 活动日志 | |

## 项目内

前缀：`/projects/:projectId`；会话内额外加 `/sessions/:sessionId`，面板页与会话共用同一套后缀：

```
/projects/:projectId[/sessions/:sessionId]/...
```

| 后缀 | 视图 | 说明 |
| --- | --- | --- |
| （无） | 设置面板（setup） | 会话模式下默认收起右侧面板 |
| `/setup` | 设置面板 | 显式展开 |
| `/exploration` | 探索面板 | |
| `/plan` | 计划面板 | |
| `/agents` | Agent 调度面板 | 仅会话模式；非会话访问会 replace 回 setup |
| `/sources` | 来源 | |
| `/cases` | 测试用例 | |
| `/cases/:caseKey` | 用例详情 | |
| `/cases/:caseKey/code` | 用例详情 · 代码 | 预览为默认，不写后缀 |
| `/cases/:caseKey/history` | 用例详情 · 历史 | |
| `/runs` | 测试运行列表 | |
| `/runs/:runId` | 运行详情 | |
| `/insights` | 洞察 | |
| `/activity` | 活动日志 | |
| `/settings` | 项目设置 · 常规 | |
| `/settings/:tab` | 项目设置子页 | tab: general / environment / behavior / testFiles / notifications |

## 旧链接兼容

项目页会把旧 query 链接 replace 到新 path（`legacyViewFromQuery`）：

- `?page=sources|runs|testCases|insights|activity|settings` → 对应 path
- `?page=run&runId=<id>` → `/runs/<id>`
- `?tab=setup|exploration|plan|agents` → `/plan` 等
- `/projects/:id/runs`、`/projects/:id/runs/:runId` 现在直接由项目页渲染（不再重定向）

## 实现位置

- `frontend/src/project-route.ts`：路径解析、路径生成、旧链接映射
- `frontend/src/App.tsx`：顶层路由、Sidebar 导航、旧链接重定向
- `frontend/src/pages/ProjectPage.tsx`：`activePage` / `panelTab` / 用例子 tab 全部由 URL 派生，`openPage` 改为导航
- `frontend/src/pages/SettingsPage.tsx`：设置子 tab 由 `/settings/:tab` 驱动

## 页面内视图（query 参数）

筛选/视图切换不改变页面身份，但会写进 query（切换用 `replace`，默认值不写）：

| 页面 | 参数 | 取值 |
| --- | --- | --- |
| `/cases` | `?status=` | all（默认）/ planned / generated / running / passed / failed / blocked |
| `/runs` | `?status=` | all（默认）/ completed / failed / running |
| `/runs` | `?source=` | all（默认）/ manual / schedule / api |
| `/runs` | `?sort=` | desc（默认）/ asc |
| `/runs/:runId` | `?view=` | map（默认）/ list / dispatch |
| `/insights` | `?tab=` | all（默认）/ covered / planned / gap |
| `/cases/:caseKey` | `?result=` | analysis（默认）/ runlog / console |
| `/cases/:caseKey` | `?view=` | replay（默认）/ recording |
| `/agents` | `?agent=` | 选中的 Agent runId |
| `/settings/agents` | `?agent=` | 选中的 Agent id |

## 仍然留在组件状态里（有意为之）

| 位置 | 状态 | 原因 |
| --- | --- | --- |
| `/cases`、`/runs` | 搜索框文字 `query` | 逐字写 URL 会污染历史；跨刷新恢复搜索词价值低 |
| `/cases` | 优先级 / 用例集筛选、表头排序 | 动态业务值，且与左侧分组折叠一起使用 |
| `/runs/:runId`、`/cases/:key` | 播放速度、步骤展开 | 纯控件状态 |
| `HomePage` | 最近项目排序、新手清单显隐 | 偏好设置，已用 localStorage |
| `TestListDetailPage` | `?add=1` 添加抽屉 | 已经是 query |

另：独立页面 `frontend/src/pages/RunsPage.tsx` 已不再有路由，`/projects/:id/runs` 统一由项目页的运行面板渲染；该文件目前只被 `RunDispatchView.tsx` 引用类型。

