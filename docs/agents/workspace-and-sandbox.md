# 会话工作目录、沙箱与并发

这份文档描述 Discovery/Planner/Generator/Healer 读取代码的当前实现，以及 20 人并行时的隔离边界。
产品闭环（新开会话 → 对话探索 → 计划 → 确认 → 生成脚本 → 执行 → 结果）没有变化，变化只在
Agent 如何拿到代码、如何驱动浏览器、以及会话/运行时的隔离方式。

## 1. 概念

| 名称 | 存储 | 边界 |
|---|---|---|
| 平台工作空间 workspace | `workspaces` 表 | 团队/租户；成员与项目归属 |
| 会话 workspace | `WORKSPACE_ROOT/<sessionId>/repo` + `/docs` | 会话私有，挂进本会话沙箱 |
| Pi 的 `cwd` | 同上 | `createAgentSession({cwd})`，内置工具的根 |

不要用“工作区”同时指代前两个。

## 2. 数据与缓存

- 运行前提：agent worker 的环境需要 `git`（克隆/切分支）；沙箱容器需要 Docker 客户端与 daemon（或 `DOCKER_HOST`）。
- 代码仓仍关联在**项目**上（`repo_snapshots`），分支不预先绑定。
- 会话第一次需要代码时调用 `workspace_sync`：
  - 分支必须来自对话；**首次同步不传分支会直接报错**，主 Agent 用 `AskUserQuestion` 问用户；
  - `git clone --depth 1 --single-branch --branch <branch> --no-tags`；
  - 已存在且指定了不同分支则 `git fetch --depth 1` + `checkout -B <branch> FETCH_HEAD`；
    不指定分支时保留当前分支，不做网络请求；
  - token 通过 `GIT_CONFIG_*` 环境变量传给 git，不写进 remote URL 或 argv；
  - 下载内容只落在本会话目录。
- 会话删除时清理目录；容器删除不影响目录，恢复会话直接复用。

## 3. 工具绑定

| Agent | 工具 |
|---|---|
| orchestrator | 对话/环境/计划工具 + `browser`（用于初始页面读取；不含代码工具） |
| discovery | `browser`（CDP：open/snapshot/click(ref)/type(ref)）、`workspace_sync`、`read`、`grep`、`find`、`ls`、`bash` |
| planner | `workspace_sync`、`read`、`grep`、`find`、`ls` + 计划工具 |
| generator / healer | `read`、`grep`、`find`、`ls` + 原有生成/修复工具 |

`gitea_tree`、`gitea_read_file`、`gitea_search_code`、`get_repo_summary` 已删除；仓库只以
`workspace_sync` 的形式出现。

路径围栏在 `policy.ts` 的 `tool_call` hook 上：`read/grep/find/ls` 只允许解析到会话目录内，
绝对路径、`~`、`..` 逃逸都会被 block。`bash` 不做路径校验，因为容器只挂载会话目录。

## 4. 沙箱

- 镜像：`sandbox/Dockerfile`（本地已有 `node:24-bookworm-slim` + git/ripgrep/fd）。
- 每会话一个容器：`reintest-sbx-<sha1(sessionId)>`。
- `docker run` 关键参数：`--network none`、`--read-only`、`--tmpfs /tmp`、`--user <host uid:gid>`、
  `--memory`/`--cpus`/`--pids-limit`、`-v <session dir>:/workspace:rw`。
- `bash` 通过 Pi 的 `BashOperations` 委托到 `docker exec`；不经过宿主 shell，不继承宿主环境变量。
- 懒启动；空闲 `SANDBOX_IDLE_MS` 后 `docker rm -f`。
- 本地调试可设 `SANDBOX_ALLOW_HOST=true` + `SANDBOX_ENABLED=false`，会退回宿主 bash，**不安全**，只用于开发。

## 5. 浏览器（CDP）

- 每个 worker 进程一个 Chromium（`--remote-debugging-port=0`），会话之间用
  `Target.createBrowserContext` 隔离。
- 导航用 `Page.navigate`，快照用 `Runtime.evaluate`，截图用 `Page.captureScreenshot`。
- 探索面板继续消费同一组事件：`browser_step`、`browser_page`、截图文件路径。
- 登录态在会话自己的 browser context 内完成，与旧 Playwright 实现一致。

## 6. 并发与会话私有

- `AGENT_CONCURRENCY` 控制每个副本的 agent-run 并发；`docker-compose.agent.yml` 提供
  4 副本 × 5 = 20 的部署片段（与 `docker-compose.sandbox.yml` 一起使用）。
- 同一会话仍由 PostgreSQL advisory lock 串行化（跨副本有效）。
- 中止：API 写 `stop_reason='abort_requested'`，持有该会话的副本轮询并 `abort()`；
  控制队列只负责尽快唤醒本进程。
- `main.ts` 不再因单个未捕获异常退出整个 worker。
- 会话读取边界是 `agent_sessions.user_id`：列表、详情、事件、截图、待确认操作、工作空间面板
  都按创建者过滤；同 workspace 的 owner/admin 也拿不到内容。

## 7. 验收命令

```bash
pnpm typecheck
pnpm check:agents
pnpm check:dispatch
pnpm check:session-acl      # 两个同 workspace 成员互相不可见
pnpm smoke:workspace        # 从真实 Gitea 克隆，校验分支/文件/清单
pnpm smoke:sandbox          # 容器内写入落到宿主、宿主 env 不泄漏、容器可删除
pnpm smoke:cdp              # CDP 导航/求值/点击/截图
pnpm smoke:concurrency      # 20 个 CDP browser context 并行
pnpm smoke:browser          # 真实 BookStack：CDP 登录/步骤/截图
pnpm smoke:discovery        # 真实模型：workspace_sync + bash + read/grep
pnpm smoke:flow             # 真实模型：orchestrator -> discovery 委派
pnpm test:integration       # 上面前六项串联
```

产品回归：用 bookstack 固定项目执行一次“新开会话 → 探索 → 计划 → 确认 → 生成 → 运行 → 结果”，
对比改造前后的事件类型、pending 流程、脚本校验结果和 execution 状态。
