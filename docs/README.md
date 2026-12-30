# Reintest 内部文档

本目录仅存放**内部研究与数据集**，不随产品发布，也不进入用户文档站点：

- `optimization/`：内部研究、竞品拆解、优化方案与验收档案（可能过期，不代表当前产品规格）。
- `test-datasets/`：内部 QA 测试目标数据集（`web-projects.json` 与说明）。
- `experiments/`：本地实验输出（当前未纳入版本库）。

面向用户的文档、截图/视频资产、文档站主题与构建脚本已迁到 monorepo 内独立的文档工作区包 [`packages/docs/`](../packages/docs/README.md)（pnpm workspace 包 `@reintest/docs`）：

- 用户手册入口：[`packages/docs/web-portal/README.md`](../packages/docs/web-portal/README.md)
- 文档工作区说明：[`packages/docs/README.md`](../packages/docs/README.md)
- 构建：`pnpm docs:build`（生成 `packages/docs/dist/`）；独立预览：`pnpm docs:dev`（`:36014`）
- 应用内入口：侧栏「文档」→ `/docs/index.html`（由前端 Vite 插件挂载 `packages/docs/dist/`）
