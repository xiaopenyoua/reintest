# 自动化测试与验证能力记录

> 日期：2026-12-09  
> 目的：记录改造前已有的自动化能力、本次新增的可重复检查，以及仍需外部环境的手工/集成验证。

## 1. 改造前已有能力

| 能力 | 命令 | 说明 | 状态 |
| --- | --- | --- | --- |
| 全仓类型检查 | `pnpm -r typecheck` | shared / db / api / agent / runner / web 各自 `tsc --noEmit` | 可重复 |
| Pi Agent SDK 冒烟 | `pnpm --filter @reintest/agent smoke` | 内存会话 + `echo` 工具，真实 LLM 调用 | 已实测通过（2026-12-09） |
| Midscene E2E 冒烟 | `pnpm --filter @reintest/runner smoke` | TodoMVC 2 条用例（确定性 Node + AI 用例），需 `MIDSCENE_*` 模型配置 | 2026-12-07 记录 2/2 通过 |
| Runner 类型检查 | `pnpm --filter @reintest/runner typecheck` | Python 引擎 + TS worker | 可重复 |
| Gitea 冒烟 | `pnpm --filter @reintest/api smoke:gitea` | 需 Gitea token/网络 | 外部依赖 |
| 无登录 UI 预览 | `pnpm dev:web` + `?preview=1` | 复刻页面与交互的视觉回归入口 | 手动 |

> 说明：仓库原本没有 Vitest/Jest/Playwright Test 配置，没有 `test` 脚本，也没有 CI。上述是改造前可用的全部自动化能力。

## 2. 本次新增的可重复检查

### 2.1 Agent 定义结构检查

```bash
pnpm check:agents
# 等价于 pnpm --filter @reintest/agent check:agents
```

覆盖：

- 5 个内置 Agent 的 key 唯一、恰好一个 orchestrator；
- 默认 orchestrator/specialist 的编译后 system prompt 与 soul 逐字节一致（防止提示词漂移）；
- 默认 `run_specialist` 描述保持 HEAD 的 Playwright Test Agents 文案；
- soul 非空；工具全部属于 `AGENT_TOOL_CATALOG`；
- 子 Agent 引用存在且非自引用；
- 15 个平台工具工厂与目录一一对应；

### 2.2 调度事件解析检查

```bash
pnpm check:dispatch
# 等价于 pnpm --filter @reintest/web check:dispatch
```

覆盖：

- 新格式：主 Agent + planner 子 Agent，工具事件按 `agentRunId` 归属；
- 旧格式：`run_started` + `run_specialist` 合成主/子节点；
- 多 turn：解析保留两个 root（UI 只渲染最近一个 turn）；
- 中断：没有 `agent_run_finished` 的 run 在 `run_finished` 后被标记 error，工具被收尾；
- 乱序：`tool_end` 先到也能生成带 detail 的完成工具。

### 2.3 数据模型迁移

```bash
pnpm db:generate     # 不应产生新的 diff
pnpm db:migrate      # 部署前置；0017/0018 为加法迁移
```

已应用到本地开发库：`agents` 表、`agent_sessions.runtime/runtime_session_id/agent_snapshot`、3 个 JSONB/runtime CHECK 约束。

## 3. 本次执行过的集成验证

| 验证 | 方式 | 结果 |
| --- | --- | --- |
| 默认 soul/工具与 HEAD 逐字节一致 | 临时脚本读取 `git show HEAD:backend/agent/src/session.ts` 对比 `DEFAULT_*` | 一致（orchestrator 5733 字符；4 个 specialist 与 ROLE_TOOLS 全同） |
| workspace 幂等种入 | `loadWorkspaceAgents(workspaceId)` | 5 个 Agent，orchestrator + 4 specialists，工具数 15/6/7/8/8 |
| 子 Agent 事件链 | 临时 session + 自定义 echo 子 Agent + `runSubagent` | `agent_run_started → tool_start → tool_end → agent_run_finished`，tool 事件 `agentRunId` 正确 |
| 主 Agent worker 全链路 | 临时 session + pg-boss `agent.run` + 真实 worker | 事件序列完整，session 状态 `idle`，runtime `pi`，snapshot 含 configHash + 5 个 Agent |
| Agents API 端到端 | 临时 API key + `GET/PATCH/POST/DELETE`（API 起在 36024） | 5 个内置 Agent；v1→v2 更新、过期版本 409、reset 恢复；A→B→A 子 Agent 环 400；内置删除 409；自定义创建/删除 200 |
| 动态模型目录 | `GET /agents`（`LLM_BASE_URL` 指向 7001 网关） | `discovery=ok`，从 `10.36.240.2:7001` 获取 `DeepSeek-V4.1-Flash-1017`；首项为“默认模型（...）”，含刷新 |
| 每个 Agent 独立模型（持久化） | PATCH planner `model=DeepSeek-V4.1-Flash-1017` | 保存成功、`version` 递增；`reset` 恢复为 null（继承默认） |
| 每个 Agent 独立模型（真实执行） | 临时 Agent `model=qwen4-35b`，`LLM_BASE_URL=http://10.36.240.2:4000` | echo 调用成功并返回 `model ok`，证明 Agent 自己的 model 生效、provider 地址来自配置 |
| 前端构建 | `pnpm --filter @reintest/web build` | 通过 |
| 预览 UI | browser-skill（`?preview=1`） | Agent 编辑器 5 个定义、工具分组、编排图；项目页无调度 tab、会话页有「Agent 调度」并能渲染动画图 |

## 4. 仍需手工/外部环境的验证

| 项 | 原因 | 建议 |
| --- | --- | --- |
| 多 Agent 并行使用不同模型 | 已验证单 Agent 指定模型；尚未在同一会话中让主 Agent 与子 Agent 分别用不同模型 | 在 4000 网关下给 planner 配 `qwen4-35b`、主 Agent 用默认模型，跑一次委派并观察请求 |
| 真实登录的 Settings 保存/重置/删除 | 需要 Keycloak 账号 | owner 登录后验证 version_conflict、runtime_unavailable、审计日志 |
| 长会话/并发会话 | 需要真实使用量 | 观察 SSE 回放与事件串行化；>10k 事件时再评估投影端点 |
| Midscene 冒烟复跑 | 外部模型与网络 | `pnpm --filter @reintest/runner smoke` |

## 5. 回归门禁建议

后续提交至少运行：

```bash
pnpm test          # = pnpm -r typecheck && pnpm check:agents && pnpm check:dispatch
```

或分别运行：

```bash
pnpm -r typecheck
pnpm check:agents
pnpm check:dispatch
```

涉及运行时/工具改动时追加：

```bash
pnpm --filter @reintest/agent smoke
pnpm --filter @reintest/runner typecheck
```

涉及执行引擎或 UI 交互时追加 `pnpm --filter @reintest/runner smoke` 与 `?preview=1` 手工检查。
