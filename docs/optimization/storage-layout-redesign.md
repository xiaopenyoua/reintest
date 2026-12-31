# 项目级 Codex Agent 存储与路径契约

## 目标

- 一个项目 = 一个 Codex Agent 根目录；同一项目下的每个 Reintest 会话是共享 `CODEX_HOME` 中的一个 Codex thread，可像 Codex 应用一样同时存在多个会话。
- 保留 Codex 原生 `CODEX_HOME` 目录结构，不改写 Codex 自己维护的 `sessions/YYYY/MM/DD/rollout-*.jsonl`、`state_*.sqlite`、`skills/`、`tmp/`、锁文件等。
- 路径自身表达范围、归属与生命周期（土豆姐路径语义）：`workspaces/<workspaceId>/<projectId>/.codex/workspace/sessions/sess--<sessionId>/...`、`projectdoc--<id>--<name>`、`sessiontmp--<id>--<name>`、`projectmem--<status>--<category>--<slug>--<id>.md`。
- 项目记忆以 `memory/` 文件为 Agent 权威上下文；DB `project_context` 仅作 UI 镜像。
- DB、session events、prompt 中不持久化本机绝对路径，统一使用相对 `storageKey`。

## 最终目录结构

```text
backend/agent/data/workspaces/
└── <workspaceId>/
    └── <projectId>/
        └── .codex/                          # CODEX_HOME = 项目共享 Codex Agent 根 = Agent cwd
            ├── AGENTS.md                    # 项目路径契约（Codex 实际以 baseInstructions 注入，不读取该文件）
            ├── config.toml                  # 仅静态配置（原子写；动态值走 thread/start|resume 的 config 覆盖）
            ├── sessions/YYYY/MM/DD/rollout-<ts>-<threadId>.jsonl
            ├── state_*.sqlite / thread_history_*.sqlite / logs_*.sqlite / ...
            ├── skills/.system/ tmp/ thread-writer-locks/ ...
            ├── inputs/
            │   ├── project-docs/projectdoc--<docId>--<name>
            │   └── repo/                    # 项目共享代码仓快照
            ├── memory/
            │   └── projectmem--<status>--<category>--<slug>--<id>.md
            ├── skills/<skill-key>/SKILL.md  # 平台按内容比对原子同步
            ├── agents/<agent-key>.md        # 当前工作区 Agent 定义快照
            ├── runs/
            └── workspace/sessions/
                └── sess--<sessionId>/
                    ├── temp-docs/sessiontmp--<attId>--<name>
                    ├── work/.reintest/{test-design-state.json,exploration-notes.md,
                    │                   browser-ownership.json,browser-navigation.json,test-cases/...}
                    └── outputs/exploration/{live.jpg,frame--<ts>--<n>.jpg}
```

## 关键实现

- `packages/shared/src/storage-paths.ts`：统一相对 `storageKey` 生成器与安全校验，供 API/Agent 共用。
- `packages/shared/src/project-memory-files.ts`：记忆文件序列化/解析/读写。
- `backend/agent/src/storage-paths.ts`：会话 → 项目布局解析、目录初始化、`AGENTS.md` 生成、旧版 `.reintest` 迁移。
- `backend/agent/src/agents/codex-runtime.ts`：`cwd` 与 `CODEX_HOME` 都是项目共享的 `.codex` 根；model/effort/context/auto-compact/features（含 multi_agent）、loopback LLM/MCP 地址通过 `thread/start|resume` 的 `config` 覆盖，避免并发会话改写 `config.toml`；`project_doc_max_bytes=0` 防止 Codex 误读上层 Reintest 仓库 `AGENTS.md`，路径契约由 `baseInstructions` 注入。
- `backend/agent/src/policy.ts`：Agent 文件工具可读项目 `inputs/`、`memory/` 与当前会话目录；拒绝其他 `workspace/sessions/sess--*`、Codex 原生运行文件与越界路径。
- `backend/api/src/routes/uploads.ts`：上传直接落入目标作用域（项目文档 / 会话临时文档 / 草稿 staging），返回相对 storage key。
- `backend/api/src/project-sources.ts`：项目文档统一迁移/落入 `inputs/project-docs/`，来源记忆写相对路径并同步记忆文件；删除文档同步删除文件与来源记忆。
- `backend/api/src/deletion.ts` / `routes/sessions.ts`：会话删除只删 `sessions/sess--<id>` 并调用 Codex `thread/delete`；项目删除整体移除 `proj--<id>`；保留旧版路径清理兼容。

## 兼容与迁移

- 旧版全局 `backend/agent/uploads/` 绝对路径上传：`materializeUploadedDocuments` 首次使用时复制进新项目文档/会话临时文档目录；删除项目仍会清理旧上传路径。
- 旧版 `data/workspaces/<sessionId>/.reintest`：首次进入新布局时复制到 `sessions/sess--<sessionId>/work/.reintest`。
- 旧版 DB-only 项目记忆：首次读取/列出时导出到 `memory/` 文件。
- 执行器产物（`backend/runner/midscene_run/executions`、verify artifacts）暂未迁移到项目根 `runs/`，沿用原有项目级清理逻辑，留作后续阶段。
