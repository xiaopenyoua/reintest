# Reintest 文档工作区（`@reintest/docs`）

本目录是 Reintest monorepo 内的**独立文档工作区**（pnpm workspace 包，`@reintest/docs`），位于 `packages/docs/`，与 `frontend/`、`backend/*`、`packages/shared/` 等包平级。它拥有自己的构建脚本、站点主题、截图/视频资产与预览服务；写文档、改样式、换截图/视频不需要改应用代码。

> 仓库根目录的 `docs/` 仍保留内部研究、验收档案与测试数据集（`docs/optimization/`、`docs/test-datasets/`、`docs/experiments/`），它们不进入用户文档站点，也不随产品发布。

## 目录

```text
packages/docs/
  web-portal/            用户文档（简体中文，TestSprite Web Portal 式细粒度）
    README.md            文档首页与分组导航（构建脚本据此生成侧栏）
    getting-started/     概览、快速开始
    concepts/            术语、生命周期、权限
    core/web/            项目创建、Agent 对话、探索、计划、用例、运行、回放、修复
    results/             首页看板、项目洞察
    project-settings/    环境与角色、项目上下文、常规、运行设置
    automation/          测试列表、排期、CI 集成、通知与活动
    admin/               工作区、分享、个人资料、API Key、Agent 设置
    faq.md                常见问题
    troubleshooting.md    故障排查
    assets/screenshots/  实机截图（WebP，26 张）
    assets/videos/       演示视频（MP4 + poster，4 支）
  site/                  文档站主题（docs.css / docs.js / vendor/mermaid.min.js）
  scripts/
    build-docs.mjs       Markdown → 静态站点（pandoc；输出 packages/docs/dist）
    static-server.mjs    静态文件中间件（支持 Range，供独立预览与 Vite 插件复用）
    serve.mjs            独立预览服务（默认 :36014，可 --watch）
    vite-plugin.mjs      前端 Vite 插件：dev/preview 挂载 /docs/，build 复制到 frontend/dist/docs
    vite-plugin.d.mts    插件类型声明
  dist/                  构建产物（gitignored，由 build-docs.mjs 生成）
```

## 命令

在仓库根目录执行：

```bash
pnpm docs:build        # 等价 pnpm --filter @reintest/docs build → 生成 packages/docs/dist/
pnpm docs:dev          # 等价 pnpm --filter @reintest/docs dev   → 构建 + 监听 + 预览 http://localhost:36014/
pnpm --filter @reintest/docs preview   # 仅构建并预览 :36014
pnpm --filter @reintest/docs clean     # 删除 packages/docs/dist/
```

也可以只构建/预览文档工作区，不启动应用：

```bash
cd packages/docs
node scripts/build-docs.mjs
DOCS_PORT=36014 node scripts/serve.mjs --watch
```

构建依赖系统 **pandoc**（`brew install pandoc`）与 Node ≥ 22；文档工作区自身没有 npm 依赖。

## 与应用的关系

- 应用左下角「文档」打开 `/docs/index.html`，由 `frontend/vite.config.ts` 中的 `docsSitePlugin()`（来自 `packages/docs/scripts/vite-plugin.mjs`）提供：
  - **开发 / preview**：Vite 中间件直接读取 `packages/docs/dist/` 并挂载到 `/docs/`；监听 `packages/docs/web-portal/` 与 `packages/docs/site/` 的变更并自动重建。
  - **生产构建**（`pnpm --filter @reintest/web build`）：`closeBundle` 先构建文档工作区，再把 `packages/docs/dist/` 复制到 `frontend/dist/docs/`。
- 生成产物 `packages/docs/dist/` 不放进 `frontend/public/`，也不进入 git（`dist/` 已忽略）；需要时构建即可。
- 如果希望把文档站独立部署到其他域名/静态服务：直接发布 `packages/docs/dist/` 即可，链接均为相对路径；此时可把应用的文档入口改为外部 URL。

## 写作约定

写作规范、术语、截图/视频规范与页面模板见 [`web-portal/README.md`](web-portal/README.md)。要点：

- 只描述 Reintest 真实存在的界面与能力；界面文案、路由、限制以源码为准。
- 用户文档页面放在 `packages/docs/web-portal/`；内部研究/验收记录放 `docs/optimization/`，不要混入用户手册。
- 页内链接使用相对路径并带 `.md` 后缀，构建时统一转为 `.html`；指向文档目录外的仓库文件（如根 `README.md`）在站点中会改写为 GitHub 链接。
- 实机截图放 `packages/docs/web-portal/assets/screenshots/`（WebP），视频放 `packages/docs/web-portal/assets/videos/`（MP4，含配乐与字幕），正文用 `<figure>` + `<figcaption>` 引用。
- 新增/重命名页面后，同步更新 `packages/docs/web-portal/README.md` 的「文档分组导航表」；构建脚本据此生成侧栏并校验链接。

## 文档来源与截图/视频

- 截图取自本地 Reintest 实例（演示项目名与数据仅作演示）；视频由实机截图 + 镜头动效/转场/合成配乐生成。
- 根目录两段 `录屏2026-12-23-*.mov` 是 TestSprite 竞品参考录屏，**不属于** Reintest 素材，不用于任何用户文档或成片。
