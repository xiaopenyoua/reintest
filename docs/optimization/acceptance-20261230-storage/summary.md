# 存储与路径契约改造验收记录（2026-12-30）

> 历史记录：本次验收对应旧 `codex-home/` 布局；当前项目根已调整为 `workspaces/<workspaceId>/<projectId>/.codex`（`CODEX_HOME` 与 Agent cwd 合二为一），详见 `docs/optimization/storage-layout-redesign.md`。

本次验收对象：一个项目一个 Codex Agent 根目录、项目共享 `CODEX_HOME`、项目记忆文件权威、路径语义化与清理闭环。延续 2026-12-29 验收方法：真实项目/会话 + 文件系统/DB/事件可复核证据；不使用站点专项规则。三套数据集 5× 用例生成基线沿用 `docs/optimization/acceptance-20261229/summary.md`，本次未重新跑长时生成任务，重点回归受影响的新项目创建、上下文读取、隔离、会话/项目清理与自动化测试。

## 1. 自动化检查

| 检查 | 命令 | 结果 |
|---|---|---|
| 全仓类型检查 + agent 检查 + 单元测试 | `pnpm test` | 通过（11 agents / 42 tools / 2 orchestrator；5/5 plan tests） |
| API 存储 smoke | `pnpm --filter @reintest/api smoke:storage` | 通过：项目上传落 `inputs/project-docs/projectdoc--...`；会话上传落 `temp-docs/sessiontmp--...`；env/来源记忆只存相对路径；`memory/` 镜像生成；删除文档同步删文件 |
| Agent 存储 smoke | `pnpm --filter @reintest/agent smoke:storage` | 通过：同项目两会话共享项目根与 `codex-home`、各自 `work` 隔离；路径策略允许 inputs/memory/本会话、拒绝其他会话与 codex-home；修改记忆文件后 Agent 读取到新内容（文件权威） |
| 会话 ACL | `pnpm check:session-acl` | 通过 |
| 路径策略 | `pnpm smoke:policy` | 通过 |
| 测试设计状态机 | `pnpm --filter @reintest/agent smoke:test-design` | 通过 |
| 前端类型检查 | `pnpm -r typecheck` | 通过 |

## 2. 真实浏览器/会话验收（全新项目，测试后已清理）

1. **新项目 + 会话创建**：通过 Web UI 新建项目并发送消息；生成目录 `ws--<wid>/proj--<pid>/{AGENTS.md,codex-home/inputs/project-docs/memory/sessions/sess--<sid>/{temp-docs,work,outputs}}`。
   - `agent_sessions.runtime_session_file` 存相对 key：`ws--.../proj--.../codex-home/sessions/.../rollout-...jsonl`，无本机绝对路径。
   - `config.toml` 仅含静态配置；动态 LLM/MCP 地址不写入共享文件。
   - rollout 的系统提示包含项目路径契约与当前会话相对路径；未误注入 Reintest 仓库自身 `AGENTS.md`。
2. **同项目多会话共享 Codex Agent**：同一项目第二个会话创建后，与第一个会话共用同一个 `codex-home`；`state_5.sqlite.threads` 记录 2 个 thread，`codex-home/sessions/...` 有 2 个 rollout 文件；会话分别记录各自 threadId。
3. **Agent 上下文读取与隔离**：
   - 读取 `inputs/project-docs/projectdoc--...md` 成功，返回文档 marker；
   - 读取 `memory/projectmem--active--conventions--...md` 成功，返回记忆 marker（仅文件存在，未写 DB 行，证明文件即为 Agent 权威来源）；
   - 尝试读取另一会话 `sessions/sess--<other>/temp-docs/...` 被拒绝（`path_outside_workspace`）。
   - 修改 `memory/` 文件内容后，`read_project_memory` 读取到磁盘上的新内容。
4. **线程恢复**：对已有会话发送第二轮消息，`runtime_session_id` 保持不变，成功恢复同一 thread。
5. **会话删除**：UI 删除第二个会话后，仅删除 `sessions/sess--<id>` 与对应 rollout；项目根、项目文档、`memory/` 与另一会话目录保留。`deleteCodexThread`（`thread/delete`）已单独实测可将 thread 从 `state_5.sqlite` 移除，并已接入会话删除路由。
6. **浏览器工具与产物**：新项目发送探索指令，浏览器打开页面并将截图写入 `sessions/sess--<id>/outputs/exploration/`；`write_exploration_notes` 写入 `sessions/sess--<id>/work/.reintest/exploration-notes.md`；事件中的截图/笔记路径为相对路径；UI 探索面板图片可正常加载。
7. **项目删除清理**：删除测试项目后整个 `proj--<id>` 目录被移除（含共享 `codex-home`、`memory/`、`inputs/`、`sessions/`）。

## 3. 结论与遗留

- 通过：存储结构、项目级共享 Codex Agent、文件权威项目记忆、路径隔离、无绝对路径落库、会话/项目清理闭环均经自动化与真实会话验证。
- 遗留透明说明：Runner 执行产物（`backend/runner/midscene_run/executions`、verify artifacts）仍沿用原项目级路径，未纳入本次项目根 `runs/`；`pnpm smoke:workspace` 依赖外部 Gitea 克隆，本次因 `git` 超时未通过（与存储路径改造无关）。
