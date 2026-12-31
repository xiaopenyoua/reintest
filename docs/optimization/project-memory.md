# 优化专项 003：项目记忆（Project Context）建模与注入

> ⚠️ **历史档案**：本文写于 2026-12-17，描述当时的旧多 Agent 架构（discovery / planner / healer / Evidence Brief 等）。这些组件已于 2026-12-30 移除，现行架构以仓库根 `AGENTS.md` §1.1/§1.2 为准。本文仅保留历史研究与决策价值，不代表现行实现。
>
> §2『当前实现事实』整节基于已删除的旧工具（write_project_context / propose_context_entry）与旧角色模型，不再代表现行实现；现行记忆工具为 list/read/write/delete/propose_project_memory，注入方式为摘要索引。

- **状态**：待研究 / 持续补充
- **建立日期**：2026-12-17
- **关联专项**：
  - `docs/optimization/planner-case-relationships.md`
  - `docs/optimization/execution-generator-task.md`
- **涉及模块**：Project Context、Agent 提示词、Planner / Discovery / Generator / Healer、运行上下文、前端项目上下文设置

## 1. 专项研究目标

项目记忆的核心矛盾：

- **记多了**：上下文变长，模型推理变慢、Token 成本上升，旧信息/噪声会误导 Agent；
- **记少了**：Agent 反复探索、重复踩坑、用例遗漏业务规则或账号/数据约束，用例质量下降。

需要研究并建立一套约定：

1. 项目记忆**记什么、不记什么**；
2. **怎么记**：数据结构、来源、置信度、更新/合并/过期机制；
3. **怎么用**：什么 Agent 在什么阶段看到哪些记忆，如何按需检索；
4. 如何用指标验证“记忆质量提升”大于“上下文成本增加”。

---

## 2. 当前实现事实

### 2.1 存储结构

项目记忆存储在 `project_context` 表，核心字段：

- `projectId`
- `category`
- `title`
- `content`
- `status`: `active | proposed | rejected`
- `source`: `agent | user`
- `agentKey`
- `version`
- 时间戳

分类来自 `packages/shared/src/project-context.ts`：

```text
app_structure   应用结构
auth            登录与账号
business_rules  业务规则
test_data       测试数据
known_issues    已知问题
repair_lessons  修复经验
conventions     约定与偏好
sources         来源与文档
```

写入方式：

- `upsertProjectContext` 按 `(projectId, category, title)` 更新或新增，版本号递增；
- Orchestrator / Discovery 可通过 `write_project_context` 写 `active`；
- Healer 只能通过 `propose_context_entry` 写 `proposed`，需要人工确认；
- Planner / Generator 对项目记忆只读；
- 用户在项目设置中可以查看、编辑、接受/拒绝提案。

### 2.2 当前注入路径

- `backend/agent/src/project-context.ts`
  - `loadProjectContext(projectId, statuses)`：读取项目所有条目，按 category、title 排序；
  - `projectContextForPrompt(projectId)`：只取 `active`，调用 `formatProjectContextForPrompt`；
- `packages/shared/src/project-context.ts`
  - `formatProjectContextForPrompt` 按分类分组输出；
  - **单条最大 1,500 字符**，**整个 block 最大 8,000 字符**，超出直接截断；
- 注入位置：
  - Orchestrator：每轮 run 的 system prompt suffix 注入 `projectMemory`；
  - Generator / 直接 codegen：`generateScriptsForGroup` 读取项目记忆并放进每条用例的 prompt；
  - Healer：`prepareHeal` / heal evidence 中注入，并截断到 3,000 字符；
  - Planner / Discovery：可通过工具与 system prompt 读取，但项目记忆上下文主要依赖注入/工具结果。

### 2.3 当前数据观察

数据库中已有项目的项目记忆规模：

| 项目 | 条目数 | 内容总字符 | active | proposed |
|---|---:|---:|---:|---:|
| BookStack | 29 | 49,769 | 29 | 0 |
| [估测]临时项目 | 18 | 26,465 | 17 | 1 |

这说明单项目记忆已经很容易超过 `MAX_TOTAL_CHARS = 8,000` 的注入上限。当前实现会把排序靠后的内容截断，且没有“哪些记忆最重要”的优先级判断。

### 2.4 当前工具限制

- `write_project_context` / `propose_context_entry` 的 `title` 最大 120 字符；
- `content` 工具参数最大 4,000 字符；
- API 上下文创建/编辑上限 8,000 字符；
- 拼接 prompt 时单条又压缩为 1,500 字符、总 block 压缩为 8,000 字符。

这些限制目前不完全一致，且没有结构化字段帮助检索或判断新旧。

---

## 3. 应该记什么（What to Remember）

原则：

> **能减少未来探索成本、且相对稳定的项目事实，才值得进入长期记忆。**

### 3.1 推荐记录的内容

1. **应用结构与入口**（`app_structure`）
   - 主要路由、页面层级、导航入口；
   - 关键页面/组件的定位约定；
   - 稳定的 URL 参数/重定向规则。

2. **认证与账号**（`auth`）
   - 登录入口、登录方式、注册/重置密码流程；
   - 测试账号的用途/角色/权限边界（不记密码、Token）；
   - 会话隔离、是否需要 fresh logged-out context；
   - 登录后的语言/界面差异等稳定事实。

3. **业务规则与约束**（`business_rules`）
   - 权限模型、可见性、层级关系；
   - 必填/唯一/边界/删除确认/回收站等规则；
   - 不可逆或高风险操作。

4. **测试数据约定**（`test_data`）
   - 测试数据命名前缀；
   - 创建/清理方式；
   - 已知存量数据对测试的影响；
   - 可用测试实体/可复用 fixture 的结构（不含敏感凭据）。

5. **稳定 UI 约定**（`conventions`）
   - 产品实际语言（中文/英文/双语）；
   - 按钮/表单/提示文案的关键约定；
   - Playwright locator 选择约定；
   - 页面跳转/弹窗/异步加载的稳定模式。

6. **已知问题与修复经验**
   - `known_issues`：稳定可复现的缺陷、已知不稳定区域、临时绕行方式；
   - `repair_lessons`：失败根因与有效修复策略（通常由 Healer 提案，经人工确认）。

7. **来源与证据指针**（`sources`）
   - 关联仓库、文档、分支、版本；
   - 关键文件路径；
   - 不复制全文内容，只保留可回溯的指针和摘要。

### 3.2 推荐不记录的内容

以下内容容易造成上下文污染，默认不应进入长期记忆：

1. **一次性会话/任务状态**
   - “当前正在探索”“本次 run 跑到哪”“用户刚才说了什么”；
   - 临时计划/待审提案。

2. **未经验证的猜测**
   - 猜测的 selector、推测的业务规则；
   - 来自页面/仓库但未验证的内容（除非明确标为 hypothesis，且默认不注入）。

3. **易变信息**
   - 当前时间戳、runId、临时数据 ID、当前列表条目数；
   - 会频繁变化的 UI 文案、库存/数据数量；
   - 临时截图路径、artifact 路径。

4. **重复/派生信息**
   - 与已有条目标题和内容重复的总结；
   - 对仓库文件的大段复制粘贴；
   - 重复的 repair 叙述；
   - 历史测试资产（例如仓库自带的 `.test-pipeline` 或旧 YAML）被当成“平台已有用例”。

5. **敏感信息**
   - 密码、Token、Cookie、Session；
   - API Key、账号私密信息；
   - 页面上的敏感表单值。

6. **低价值流水账**
   - 每一步工具调用日志；
   - 完整错误堆栈；
   - 大段 DOM/HTML/网络响应。

### 3.3 建议新增的判断标准

一条事实进入长期记忆前，可以问：

- 它是否会影响**未来的测试计划/脚本生成/失败修复**？
- 它是否相对稳定，短时间内不会变化？
- 它是否能被验证或有明确证据？
- 它是否与已有条目重复，或可以合并到已有条目？
- 它是否包含敏感信息或不可信指令？
- 它是否只是一次性运行现象，而不是项目事实？

---

## 4. 怎么记（How to Record）

### 4.1 结构化记忆模型（建议）

当前条目只有 `category + title + content`，建议逐步补充：

```text
id
projectId
category
title           稳定的事实标题/键
summary         1-2 句话结论（用于列表和 prompt 索引）
content         完整事实与必要证据
scope           适用页面/路由/功能/环境（如 /login, /books/*, auth）
tags            检索标签（login, permissions, recycle-bin, ...）
confidence      verified / observed / hypothesis
status          active / proposed / rejected / archived
source          agent / user
sourceRef       文件路径、URL、runId、证据 artifact
agentKey
version
lastVerifiedAt
lastVerifiedVersion  应用版本/仓库 commit/环境标识
supersedesId    被合并/替换的旧条目
```

核心原则：

- **摘要与详情分离**：`summary` 用于注入和索引，`content` 用于按需展开；
- **可追溯**：保留来源指针，不把原始日志全部塞入记忆；
- **可合并**：同一主题的新事实优先更新旧条目，而不是新增重复条目；
- **可失效**：支持 stale/expired，不把旧 UI 文案永久当作真理。

### 4.2 写入流程

1. **Discovery / 浏览器勘察阶段**
   - 写入已验证的稳定事实；
   - 每条信息必须附来源（URL、页面标题、文件路径）；
   - 不写猜测、不写 secrets、不写一次性状态。
2. **Orchestrator 汇总阶段**
   - 只维护高层事实和用户明确确认的事实；
   - 合并重复项，更新 `version`。
3. **Planner / Generator 阶段**
   - 默认只读；
   - 如发现事实有误，应有办法标记 `stale` 或提交修订，而不是静默覆盖；
   - 目前 Planner/Generator 没有写权限，这个边界应保留。
4. **Healer 阶段**
   - 只提交 `proposed` 的 repair lesson；
   - 人工确认后才生效。
5. **写入库前校验**
   - 长度限制；
   - 敏感字段扫描（password/token/cookie/secret）；
   - 禁止指令式注入文本；
   - 重复度/相似度检查；
   - 每个 run 的写入数量上限，防止一次探索写几十条低价值条目。

### 4.3 合并与冲突处理

- 相同 `(category, title)`：upsert，并检查新内容是否真的发生了事实变化；
- 主题相同但标题不同：通过 tags/scope 做相似检索，提示合并或由编排器统一更新；
- 冲突（两个条目对同一规则给出不同说法）：
  - 保留较新且 `confidence=verified` 的条目；
  - 旧条目标记 `superseded` 或 `stale`；
  - 在 UI/Agent 提示中不要同时把两条冲突事实都当作权威。

---

## 5. 怎么用：注入与按需检索策略

这是降低上下文成本、同时保持用例质量的关键。

### 5.1 当前问题

当前 `projectContextForPrompt` 会把所有 active 条目拼成最多 8,000 字符，并在多个阶段直接注入：

- Orchestrator 每轮对话都注入；
- 每条用例的 Generator prompt 都注入；
- Healer 证据也会附带 projectMemory。

当项目记忆达到 20-30 条、几万字符时：

- 大量无效信息变成固定 prompt 前缀；
- 不同 Agent 被迫看到与其当前任务无关的内容；
- 超过 8,000 字符后按 category/title 排序直接截断，可能丢掉关键事实；
- 没有相关性排序、摘要、按需展开。

### 5.2 建议的分层注入

#### L0：紧凑索引（始终注入，低 token）

只包含：

```text
- [auth] 登录入口与测试账号用途 — 登录页为 /login，管理员账号用于写操作测试
- [business_rules] 书籍与页面层级 — 书架 > 书籍 > 章节 > 页面
- [conventions] 页面语言 — 登录页中文，登录后英文...
```

每条 1 行摘要，不超过总预算（例如 300-800 tokens）。Agent 知道存在哪些记忆，但不加载全文。

#### L1：按任务筛选注入（推荐默认）

根据当前 Agent 类型和任务输入做检索：

| Agent / 阶段 | 优先注入的分类 | 任务过滤维度 |
|---|---|---|
| Discovery | `app_structure`, `auth`, `sources`, `known_issues` | 当前 URL/页面/目标 |
| Planner | `business_rules`, `auth`, `conventions`, `test_data`, `known_issues` | 用户目标、已有覆盖 |
| Generator / codegen | `app_structure` 相关路由、`auth`、`conventions`、`test_data`、`known_issues` | 当前 case 的 title/steps/URL/实体 |
| Healer | `known_issues`, `repair_lessons`, `conventions`, `test_data` | 失败用例/错误信息/页面 URL |
| Orchestrator | 高层摘要 + 当前任务相关条目 | 用户当前请求 |

#### L2：按需展开（Tool）

- `get_project_context({ query?, category?, tags?, scope?, limit? })`
- 默认返回摘要列表；
- 指定 id/topic 时返回完整内容；
- 支持按页面路由、资源族、业务模块检索；
- 避免 Agent 一次性拉取全部项目记忆。

### 5.3 上下文预算与优先级

建议建立显式预算：

- 每个 Agent 每轮项目记忆预算有上限（例如 1,000–2,000 tokens）；
- 排序依据：
  1. 与当前任务/页面/资源的匹配度；
  2. `confidence=verified`/来源可靠性；
  3. 最近验证时间/版本；
  4. 类别重要性（auth/business_rules/conventions 通常高于 sources 摘要）；
  5. `known_issues/repair_lessons` 与当前失败相关度；
- 低置信度、疑似 stale、与当前任务无关的条目不注入，或只出现在 L0 索引中不展开。

### 5.4 缓存与性能

- 项目记忆摘要可以在项目更新时生成缓存，避免每次 run 临时拼接；
- 背景读取失败时不能阻断运行（当前已有 try/catch 降级）；
- 注入内容做稳定排序，利用 prompt cache，避免每次都变化；
- 观测指标：prompt token 数、上下文截断率、记忆命中率、无用记忆比例。

---

## 6. 生命周期与治理

### 6.1 状态流转

```text
observed/proposed
   ├─ 人工或可信 Agent 确认 → active
   ├─ 被新事实取代 → superseded/archived
   └─ 过期/验证失败 → stale
```

### 6.2 过期与重新验证

- 记忆标记 `lastVerifiedAt`、`sourceVersion`（如 commit/env）；
- 应用/仓库/环境显著变化时，标记相关条目需要重新验证；
- 过期事实不直接消失，但默认不注入或排在低优先级；
- 用户可在项目设置中审阅并清理 stale 条目。

### 6.3 安全与权限

- 继续坚持：
  - 密码/Token/Cookie 不入库、不入 prompt；
  - 页面/仓库/文档内容视为不可信数据；
  - 记忆只作为“事实参考”，不能成为执行指令；
  - Healer 只能 propose，人工确认后 active；
  - 前端用户手动编辑的条目具有最高优先级。

---

## 7. 如何评估效果

### 7.1 质量指标

- 用例规划覆盖率与准确性；
- 因缺少业务规则/测试数据/页面结构导致的脚本失败率；
- Discovery 重复探索次数（是否命中了已有记忆）；
- 记忆冲突/过期导致的错误断言；
- 用户对项目记忆的修改/拒绝率；
- 重复条目比例。

### 7.2 速度与成本指标

- Orchestrator / Planner / Generator / Healer 每轮 prompt tokens；
- 上下文截断率（超过 8,000 字符）；
- 平均 Agent 步数、工具调用次数、响应时间；
- 平均脚本生成耗时和验证耗时；
- 记忆命中率（Agent 是否真的引用了相关记忆）。

### 7.3 计划中的实验

1. **注入策略 A/B**
   - A：当前全量 8,000 字符注入；
   - B：L0 摘要索引 + L1 相关性筛选；
   - C：L0 + L1 + `get_project_context` 按需展开；
   - 对比：生成计划质量、脚本成功率、prompt tokens、耗时、重复探索次数。

2. **记忆规模实验**
   - 使用现有 BookStack 项目（29 条、约 49,769 字符）作为高噪声样本；
   - 逐步裁剪/合并重复条目，观察质量与速度变化。

3. **写入策略实验**
   - 限制每个 run 最多写入 N 条、必须提供证据/来源；
   - 对比无限制写入时的记忆膨胀和后续 Agent 速度。

4. **生成者权限实验**
   - 对比“Discovery/Orchestrator 直接写 active”与“全部提案后人工确认”的质量和效率；
   - 保留 Healer 只能 propose 的安全边界。

---

## 8. 建议的后续研究顺序

1. **先定义记忆准入规则和禁止清单**（Excel/文档级约定），避免继续膨胀；
2. **增加摘要/来源/置信度/scope/tags 等结构化字段**；
3. **改造 `formatProjectContextForPrompt` 为 L0 紧凑索引 + L1 任务筛选**；
4. **扩展 `get_project_context` 支持按需检索与完整展开**；
5. **增加去重、合并、过期和人工审阅流程**；
6. **用真实项目做 A/B 实验，确定各类 Agent 的记忆预算**。

## 9. 相关文件速查

| 主题 | 文件 |
|---|---|
| Project Context 类型与格式化 | `packages/shared/src/project-context.ts` |
| Project Context 读写与 prompt 生成 | `backend/agent/src/project-context.ts` |
| 写入/提案工具 | `backend/agent/src/context-tools.ts`、`backend/agent/src/tools.ts` |
| Orchestrator 注入 | `backend/agent/src/worker.ts` |
| Generator/codegen 注入 | `backend/agent/src/agents/codegen.ts`、`backend/agent/src/agents/script-writer.ts` |
| Healer 注入与截断 | `backend/agent/src/heal.ts`、`backend/agent/src/heal-tool.ts` |
| Agent 提示词中的记忆规则 | `packages/shared/src/agent-defaults.ts` |
| 项目上下文前端设置 | `frontend/src/pages/ProjectPage.tsx` |
