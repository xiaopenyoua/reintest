# HyperFrames 评估报告：用于 Reintest 宣传视频与使用教程视频

> 评估日期：2026-12-30（UTC）｜对象：<https://github.com/heygen-com/hyperframes>（HyperFrames，HeyGen 开源项目）
> 依据：调研底稿 `/tmp/reintest-docs/research/hyperframes.md`；源码/文档核对 `/tmp/reintest-docs/hyperframes-src`（main，2026-12-30 稀疏检出）；本机 `ffprobe` 复核。定位：团队内部评估，非用户产品文档；未在本机实测标「需实测」，依赖当前界面/脚本细节标「需核实」。

## 0. 结论

### 0.1 一句话结论

**可以用，且是本项目当前最合适的方案之一。** HyperFrames 是 Apache-2.0 开源、把 HTML/CSS/JS（GSAP 等可寻址时间线）逐帧确定性渲染为 MP4 的框架；官方提供 10 个 Agent Skills、完整 CLI、约 450 个可复用动效块与自动质量检查，适合「真实 UI 录屏 + HTML 动效/字幕/标注/配音」的宣传片与教程片。主要成本在素材准备、脚本定稿与审片，而非工具适配。

### 0.2 分场景结论

| 场景 | 结论 | 推荐路径 | 主要前置 | 初估工作量 |
|---|---|---|---|---|
| 宣传视频（60–90 秒） | **适合，推荐** | Codex/Claude Code + 官方 skills 写 HTML 工程；真实 UI 片段（现有实机截图/文档短片 + 必要补录）+ HTML 动效/字幕/配音/BGM；本地 `render` 出 1080p MP4 | 镜头表、旁白稿、Logo/中文字体/品牌色、干净 UI 素材、音乐授权 | 首次含环境预研约 3–5 人日；后续每支 2–3 人日（不含真人配音与重录等待） |
| 使用教程视频（分章节） | **适合，但需先粗剪录屏** | 同一工具链；按章节拆 composition；长录屏/补录素材用 ffmpeg（或剪映）切成 5–20 秒片段后导入，再用 `ui-focus-zoom`、`marker-highlight`、`browser-device-stage`、`caption-*` 等包装 | 时间码脚本、章节化录屏、校对过的中文字幕/旁白 | 首集含模板约 2–3 天；后续每集约 1.5–2.5 天 |

### 0.3 推荐用法

- **主路径：开源 CLI + 官方 skills（Codex/Claude Code 驱动）+ 本地渲染**。免费、无需 HeyGen 账号、工程是可进 Git 的纯 HTML 与本地素材（调研底稿 §0.1–0.2；`README.md`）。**不需要 Pro**：Reverse any video、Style sampling、Studio Reference/云导出才需 Pro（$25/月），本项目走本地 CLI/skills 即可（定价页 2026-12-30 抓取）。
- **不要当 NLE 用**：HyperFrames 擅长既定剪辑的合成与动效，不适合直接剪超长录屏；粗剪交给 ffmpeg/剪映，HyperFrames 负责包装、字幕、音频与终渲（调研底稿 §3.1、§6.2；`docs/prompting/editing-existing-videos.mdx`）。

## 1. HyperFrames 概览

### 1.1 定位

- 仓库描述：*"Open-source AI video editor: edit your footage, create and remake any video with Claude Code, Codex or HyperFrames Studio app. Write HTML, render MP4. By HeyGen."*
- README：*"a free, open-source framework (Apache 2.0) for turning HTML, CSS, JavaScript, media and seekable animations into deterministic MP4 videos"*；**无 React 要求、无专有工程格式、无构建步骤**；主打产品宣传/launch、教程/explainer、功能公告与含真实 UI 录屏的演示片（`/tmp/reintest-docs/hyperframes-src/README.md`、`skills/hyperframes/references/types/{launch,explainer}.md`）。

### 1.2 开源免费能力与 HeyGen/Studio/付费边界

| 能力 | 开源 / 本地免费 | HeyGen 账号 / 付费 |
|---|---|---|
| 框架、CLI、engine、producer、player、浏览器编辑器 | Apache-2.0，免费 | — |
| 本地渲染（MP4/MOV/WebM/GIF/PNG 序列/HLS） | 无限、无需账号 | 云渲染按 credits（4K 按 1.5×） |
| Agent skills（核心 6 + 按需 4，共 10 个） | 随仓库/CLI 分发 | `/reverse-any-video`、`/style-sampling` 属 Pro |
| 本地 TTS / 转写 / 抠像 / 网站捕获 | Kokoro 本地（CLI 内置/`--list` 默认列表仅 1 个中文女声 `zf_xiaobei`；Kokoro 共 54 个音色、8 种语言，可通过 `--voice` 指定其他有效 Kokoro 音色 ID，实际可用性与自然度需实测）、Whisper、u2net、`capture <url>` | HeyGen Voice Turbo / 声音克隆 / 10,000+ 曲库 / 云端 cutout |
| Studio | 浏览器编辑器 `npx hyperframes preview` 本地开源 | 桌面 app 免费计划需 HeyGen 登录；云导出仅 Pro/Max |

> 定价页（2026-12-30 抓取）：Free $0（5,000 一次性 credits、每月 3 个 AI 视频片段、本地导出无限、云导出不含）、Pro $25/月、Max $59/月；README 另称新网页账号一次性最多 20,000 credits。价格/额度以购买时页面为准（调研底稿 §1.3）。

### 1.3 工作原理

- **Composition = HTML + `data-*` 时序 + paused 时间线**：定时元素需 `class="clip"`、`data-start`、`data-duration`；多场景用子 composition（`data-composition-src`）；动效首选 paused GSAP timeline 并注册到 `window.__timelines["<data-composition-id>"]`，也支持 CSS/WAAPI/Lottie/anime.js/Three.js/Canvas（监听 `hf-seek` 重绘）（`skills/hyperframes/SKILL.md`、`references/format.md`）。
- **确定性渲染与 macOS**：逐帧 seek → 无头 Chrome 截帧 → FFmpeg 编码混音；页面注入虚拟时钟（`__HF_VIRTUAL_TIME__`）接管 `Date`/`performance.now`/`rAF`/`Math.random`，视频源帧由 FFmpeg 预抽取；同机同输入同输出，跨机用 `render --docker`。macOS 不走 BeginFrame，走 screenshot 模式 + `--disable-partial-raster`，确定性在 macOS（SwiftShader + Metal）有像素级测试（`docs/concepts/determinism.mdx`、`packages/engine/src/services/videoFrameExtractor.ts`）。
- **质量门**：`check --json` 汇总 lint + 运行时 + 布局/可读性/对比度；`snapshot --review` 输出联系表；工艺警告含 `line_unread`、`dead_stretch`、`text_below_floor`、`first_frame_empty`、`film_silent`、`blank_span`，`sweep_static`（`check` 的逐帧判定：≥3 秒画面不变且 GSAP/CSS/Web 时间线或动画从未被 seek 驱动时为 error；其他静止画面如静态标题卡仅为 warning，`--strict` 才使运行失败）（调研底稿 §2.6、`references/review.md`、`docs/packages/cli.mdx`）。

### 1.4 创作方式

- **Agent skills**：`npx hyperframes skills update`（Codex，装到 `~/.agents/skills`，核心 6 个）或 `npx skills add heygen-com/hyperframes`；Claude Code 用 `claude plugin marketplace add heygen-com/hyperframes` + `claude plugin install hyperframes@hyperframes`。核心 `/hyperframes` 持有 12 条渲染契约、工作循环与 references；`/hyperframes-cli`、`/hyperframes-registry`、`/media-use` 覆盖 CLI 任务、约 450 个源码块、媒体与混音（`README.md`、`docs/guides/with-codex.mdx`、`docs/guides/with-claude-code.mdx`）。
- **CLI 常用命令**：`init`、`doctor [--json]`、`lint`、`check [--json]`、`validate`（已废弃，功能已合并到 `check`，仅兼容旧自动化保留）、`snapshot [--at|--range|--review]`、`timeline --json`、`preview`、`render [--quality draft|looks] [--fps] [--resolution] [--workers] [--chroma-subsampling 444] [--background]`、`transcribe`、`tts`、`audio <video> --json`、`normalize-audio`、`media-treatment`、`add <registry-item>`、`measure cuts`、`clean`、`telemetry`（调研底稿 §2.5–2.6；`docs/packages/cli.mdx`）。
- **Studio / 托管**：浏览器编辑器支持时间线 move/trim/split、关键帧、字幕；桌面 app 闭源分发、需 HeyGen 登录、可接入 Claude Code/Codex；托管 MCP（`mcp.heygen.com/mcp/hyperframes/`，beta）云端建片，**不推荐**用于内部素材（调研底稿 §2.7、`docs/guides/mcp.mdx`）。

### 1.5 关键能力与成熟度

- **动效与素材块**：`registry/` 约 450 个可安装源码块（调研底稿 `git ls-tree` 计数：213 blocks + 239 components + 9 examples），含 `browser-device-stage`、`ui-focus-zoom`、`agent-cursor`、`cursor-annotate`、`marker-highlight`、`hw-callout-circle`、`titlecard-*`、`cta-lockup`、`logo-sting`、`transitions-*`、`count-up`、`data-chart`、`caption-*` 20+ 样式等（`README.md`、调研底稿 §3.5）。
- **视频/音频**：`<video data-media-start data-duration muted playsinline>` 裁剪；`data-playback-rate` 0.1–10× 与 `data-automation` rate lane 速度曲线；包裹层缩放/画中画；`data-color-grading` 调色；`<audio id ...>` 旁白/BGM/`data-fx-carve` 自动 ducking、`normalize-audio`、渲染后 `audio --json` 响度校验（`docs/reference/{html-schema,speed-ramps,audio-effects}.mdx`、调研底稿 §3.1）。
- **中文与字幕**：`transcribe --language zh --model medium`（Whisper；Parakeet 25 种语言不含中文）生成词级时间戳并回填字幕；CJK 每条字幕约 21 字；**内置字体不含简体中文**，必须自备 woff2 并 `@font-face`（`docs/packages/cli.mdx`、`references/format.md`）。
- **变量与批量**：`data-composition-variables` + `render --batch rows.json` 做多版本/多语言；按章节拆 composition 后可 `render --composition ...` 单独出片（调研底稿 §2.2）。**成熟度（2026-12-30）**：约 116,430 stars、11,279 forks、约 225 名贡献者、276 个 open issues（GitHub API，调研底稿 §1.4）；版本仍为 **0.10.x**（npm `hyperframes@0.10.82`，最新 5 个 tag 集中在 12-27 至 12-30），契约可能高频变动，**建议固定版本**（如 `npx hyperframes@0.10.82`）。

## 2. 与现有视频素材的结合：素材盘点与正确用法

### 2.1 仓库根目录两段 `.mov` 的真实来源（2026-12-30 抽帧复核）

对根目录两段录屏抽帧检查（30s / 180s / 400s / 700s 等）后确认：**它们录制的是 TestSprite（竞品）的 Web 门户界面，不是 Reintest**。

| 文件（仓库根目录） | 编码 / 分辨率 / 帧率 | 时长 | 大小 | 音轨 | 实际内容 |
|---|---|---|---|---|---|
| `录屏2026-12-23-生成用例.mov` | H.264 / yuv420p / 2302×1290 / 容器标称 59.94 fps（60000/1001），**实际 VFR**：均帧约 52.07 fps（160308/3079），53,436 帧 | 1026.33 s（约 17:06） | 400.6 MB | 无 | TestSprite 英文界面：Setup / Exploration / Plan、Exploration Notes、`Claude Opus 5.5`、tokens / credits 计数等 |
| `录屏2026-12-23-运行测试.mov` | H.264 / yuv420p / 2302×1290 / 容器标称 59.94 fps（60000/1001），**实际 VFR**：均帧约 53.65 fps（3614000/67369），18,070 帧 | 336.85 s（约 5:37） | 345.3 MB | 无 | TestSprite 运行页：地图视图、`Connect GitHub CI/CD`、测试面板、失败分类与 Auto-heal 等 |

- 判定依据：界面语言为英文、出现 TestSprite 特有的 `Connect GitHub CI/CD` / `View Test Cases` / credits / `Claude Opus 5.5` 等元素；运行项目为 `react.invoicing.co/demo`（Invoice Ninja Demo）。Reintest 的实际界面为中文（侧栏「首页 / 所有项目 / 测试列表 / 测试排期 / 设置」，项目页为「设置 / 探索 / 计划」），两者不是同一产品（对照 `packages/docs/web-portal/` 的实机截图即可确认）。
- 素材日期 2026-12-23，Reintest 文档与截图对应 2026-12-30 源码；两段素材均为**可变帧率（VFR）且无音轨**（逐帧 pts 含大量丢帧间隔：生成用例 17 ms 间隔 47,897 个、33 ms 3,791 个、50 ms 711 个；运行测试 17 ms 16,745 个、33 ms 1,025 个）。
- **结论与红线**：这两段录屏只能作为竞品功能/交互参考与流程对照，**绝不可作为 Reintest 宣传片或教程片的画面素材**（会造成品牌与产品误导，并涉及第三方 UI/内容版权）。若保留在仓库，应仅在内部研究文档引用；制作 Reintest 视频时不要把它们放进工程或时间线。

### 2.2 Reintest 可用的真实素材现状

- **实机截图**：`packages/docs/web-portal/assets/screenshots/` 现有 26 张 1440 宽 WebP 截图，覆盖首页看板、所有项目、新建项目、项目设置、环境与角色、探索/笔记、测试计划、测试用例、运行列表、地图 / 调度 / 列表视图、步骤回放、洞察、测试列表 / 详情 / 排期、设置 / Agent / API Key、成员、活动日志等。
- **文档短片**：`packages/docs/web-portal/assets/videos/` 现有 4 支 1280×720@30fps、含配乐与字幕的 MP4（product-tour 约 59s、generate-cases 约 30s、run-and-replay 约 39s、automation-and-admin 约 43s），由本地脚本基于上述实机截图 + 推拉/聚焦高亮/光标点击/转场 + 合成配乐生成，已嵌入 `packages/docs/web-portal/` 的应用内文档站点。
- **可直接用于 HyperFrames 工程的素材**：上述截图与短片（`<img>` / `<video>` 输入、或作为分镜与取景参考）；若需要真实交互镜头（等待、滚动、菜单展开、表单填写），需用 browser-skill 重新录制 Reintest 本身（1920×1080 或 2560×1440、30/60 fps CFR、演示账号、干净数据、隐藏通知与书签栏、脱敏）。
- 隐私与质量：截图中的示例项目名、环境地址与角色账号均来自本地演示实例；正式片如需公开，应按脱敏清单替换或打码，并对录制账号使用专用演示数据。

### 2.3 能力对照：HyperFrames 擅长 vs 需要外部工具

| 需求 | HyperFrames | 说明 / 外部工具 | 不确定性 |
|---|---|---|---|
| 录屏导入、裁剪、切分 | ✅ | `<video>` + `data-media-start`/`data-duration`；`timeline trim/split`；长源先切 5–20 秒片段 | MOV 播放/抽取需实测 |
| 缩放、裁切、画中画、设备外框 | ✅ | 包裹层 CSS + `browser-device-stage`/`device-frame-stage`；`z-index` 定层级 | 取景需逐镜调试 |
| 叠加标题、卖点、标注、圈注、高亮、光标 | ✅ 核心强项 | HTML/CSS/SVG/Canvas + GSAP + registry 块（`ui-focus-zoom`、`marker-highlight`、`hw-callout-circle`、`agent-cursor` 等） | 中文排版需实测 |
| 字幕 | ✅ | Whisper 中文转写 + 20+ `caption-*` 样式；约 21 字/行；可导出 SRT/VTT | 中文识别质量需实测 |
| 旁白 / TTS | ✅ 本地或外采 | CLI 内置/`--list` 默认列表只有 1 个中文女声 `zf_xiaobei`；Kokoro 实际提供 54 个音色（8 语种），可 `--voice` 显式指定其他中文/男声音色 ID；正式片建议真人或 HeyGen Voice Turbo/外部 TTS | 其他中文音色的可用性与自然度需实测 |
| 音乐 / 音效 / 混音 | ✅ | `<audio>`、`data-fx-carve`、`normalize-audio`、19 个内置 SFX（调研底稿）；BGM 需自备并确认授权 | 曲库/授权需核实 |
| 变速 / 转场 / 调色 | ✅ | `data-playback-rate`、rate lane、`transitions-*`、`data-color-grading`、`media-treatment` | 性能影响需实测 |
| 长录屏粗剪（挑片段） | ⚠️ 不适合为主 | 浏览器编辑器无 slip/slide/roll；用 ffmpeg、`measure cuts` 或剪映粗剪后导入 | — |
| 交互录屏 / 系统点击声 | ❌ | HyperFrames 不录屏；`capture <url>` 只抓静态页面；用 browser-skill 或系统录屏 | — |

### 2.4 推荐素材处理流程

1. **镜头清单**：从 `packages/docs/web-portal/assets/screenshots/` 与 4 支短片里选镜头，或为动态流程写补录脚本（页面路径、操作步骤、目标区域、等待点、脱敏项）；不要用根目录两段 TestSprite 录屏作为 Reintest 画面。
2. **补录真实 Reintest 流程**：用 browser-skill 在 1920×1080 或 2560×1440、30/60 fps CFR、演示账号与干净数据下录制；关闭通知与书签栏；同一套录屏可同时产出文档截图、封面帧与教程片段。
3. **切片段与归一化**：`ffmpeg -ss <hh:mm:ss> -i <remuxed.mp4> -t <秒> -vf "scale=1920:1080:flags=lanczos,fps=30" -c:v libx264 -crf 16 -preset medium -an clips/xxx.mp4`；放 `assets/clips/` 便于缓存、审片与版本管理（调研底稿 §3.2、§9.3）。
4. **工程内引用**：`<video class="clip" src="assets/clips/xxx.mp4" data-start="..." data-duration="..." data-media-start="..." muted playsinline>`（或 `<img>` 引入截图）；叠加层独立 `data-start`/`z-index`；旁白/BGM 用独立 `<audio id ...>`。
5. **复用文档资产**：HyperFrames 生成的封面帧、GIF 或短片若需要进入文档站点，按 `packages/docs/web-portal/README.md` 的约定放入 `packages/docs/web-portal/assets/` 并运行 `pnpm docs:build`。

## 3. 宣传视频方案（60–90 秒）

### 3.1 设计原则（官方 `references/types/launch.md`、`story.md`）

- **Real UI, never a mockup**：所有号称产品的画面必须是真实产品；缺画面用明确标注的占位或补录，绝不发明按钮/假 dashboard；Logo、图标、字体用品牌自有文件。**避开官方套路**：开场在提示框打字、三个特性卡片、暗化截图上压标题、角落挂 Logo、虚构仪表盘。
- **结构**：`hook → tension → reveal → proof → payoff → claim → end card`；官方 35 秒参考占比约 Hook 8%、Tension 12%、Reveal 8%、Proof 40%、Payoff 20%、Claim 8%、End card 8%，60–90 秒按比例扩展。
- **镜头语言**：先交代完整工作区，再放大关键控件/结果到真实尺寸 1.6–2×（1080p 下文字 ≥ 26 px），再把结果放回界面；镜头移动 0.4–0.6 秒带运动模糊；光标占画幅 4–7%、从画外进入、点击与下一变化同帧；容器 morph 代替硬切；结尾 5–10% 为 Logo 落版（画宽 15–30%，做成「点击→填充上升→字标擦入」），CTA 停留 1.5–3 秒。
- **文案**：标题每行约 ≤ 6 词、一行一个；真实数字只用可查证者；禁用 "unlock/seamless/game-changer/revolutionize" 等空泛词；旁白（若启用）不与屏幕文字逐字重复。文档短片已含合成配乐、无旁白；正式宣传片是否加真人旁白需先决策，不加旁白时用大字标题 + 音乐/音效承载。

### 3.2 分镜草案（约 75–80 秒示例；文案为草案，需产品/市场确认）

| 时间 | 段落 | 画面与素材来源 | 文案 / 旁白要点 | 动效 / 组件建议 |
|---|---|---|---|---|
| 0–6 s | Hook（约 8%） | 真实 UI 快切：待审用例列表 / 运行地图节点 / 步骤回放画面（用 `packages/docs/web-portal/assets/screenshots/` 实机截图或补录，需核对当前 UI） | 「Web 测试，不该从写脚本开始。」（待定） | 大标题 + 快速推近 + `whip-pan-cut`；首帧不空；不用提示框打字开场 |
| 6–15 s | Tension（约 12%） | 抽象排版/真实界面灰阶片段（不伪造产品 UI）：手写用例、页面改版、脚本失效的节奏剪辑 | 「找入口、验规则、清数据；页面一改，脚本又失效。」 | `kinetic-type-swap`/快切 + 低饱和调色；音乐压低制造停顿 |
| 15–21 s | Reveal（约 8%） | 品牌背景 + Logo/Wordmark；产品名出现 | 「Reintest：用对话，让 Agent 探索、生成并运行端到端测试。」 | `logo-sting`/`titlecard-lockup`；容器 morph 进入下一段 |
| 21–51 s | Proof（约 40%，3–5 个动作） | ① 对话输入目标与确认卡（实机截图/补录，参考 generate-cases 短片）；② 探索页签/Exploration Notes/行为证据/清理验证步骤卡；③ 计划页签提案与 diff；④ 运行地图（节点/边/扫描带）；⑤ 步骤回放/元素框选/截图证据 | 每动作一句短句：「说清要测的业务」「Agent 在真实页面验证行为并清理自建数据」「先审阅，再应用」「真实浏览器执行，每一步有证据」 | `browser-device-stage` + `ui-focus-zoom` + `marker-highlight`/`hw-callout-circle` + `cursor-zoom-follow`；等待段 2–4× 快进并标注；不用冻结截图平移冒充动作 |
| 51–65 s | Payoff（约 20%） | 提案「应用并运行」→ 运行结果/通过状态 → 运行地图全貌（真实流程连续镜头；需补录或由实机截图/短片拼接） | 「从一句话目标，到可运行、可追溯的测试用例。」 | 最大视觉时刻只出现一次；`zoom-through-transition`/连续 camera rig；可加 `success-check`；数字仅用真实可查数据 |
| 65–71 s | Claim（约 8%） | 产品界面语境 + 一句主张 | 「不是生成脚本，是跑通真实业务的端到端测试。」（待定） | 单行走字 + 轻材质；避免三卡并列 |
| 71–79 s | End card（约 8%） | 品牌落版 + 真实 CTA（网址/二维码/「立即体验」） | Slogan + CTA；停留 1.5–3 秒 | `logo-brand-close` + `cta-lockup`；字标擦入 + CTA 出现 |

> 版本策略：先做 45–60 秒主片（16:9、1080p30）；再用变量/场景重排裁 15–20 秒竖版（9:16，`render --resolution portrait`）或社媒版（调研底稿 §5.3）。

### 3.3 如何用 HyperFrames 实现

- 工程结构：`index.html`（根 composition：总时长、全局音频、场景挂载）+ `compositions/*.html`（每段一个场景，各自 paused timeline、场景局部时间从 0 开始）+ `assets/{clips,audio,fonts,logo}`；中文 `@font-face` 指向 `assets/fonts/*.woff2`（调研底稿 §2.2、`references/format.md`）。
- 真实录屏用 `<video class="clip" ... muted playsinline>`；标题/标注/字幕是独立定时 HTML 层；旁白、BGM、音效是独立 `<audio id ...>`（调研底稿 §3.2）。
- 工作循环：读 `/hyperframes` skill → `SPEC.md`（把形容词变数字、按帧列 shots、禁用套路）→ 搜索/安装 registry 块 → 写场景 → `lint` → `check --json` → `snapshot --review` + `REVIEW.md` → 人审 `preview` → `render --quality draft` → `render --quality looks` → `ffprobe` 与 `audio <video> --json` 校验（调研底稿 §2.6、§9.3）。命令以当前 CLI 版本 `--help` 为准（0.10.x 更新快，需先核对）。

### 3.4 前置素材与工作量

- **品牌**：Logo/Wordmark 矢量；可商用中文 woff2（按品牌/法务确认）；品牌色基线可参考 `frontend/src/styles.css`（`--blue: #0062aa`、`--text: #1a1917`、`--sidebar: #0d0d0d`、`--surface-2: #fbfbfa`、`--green: #047857`、`--amber: #b45309`、`--red: #be123c`，**以正式 VI 为准**）；Slogan 与中英文定名。
- **真实 UI 素材**：从 `packages/docs/web-portal/assets/` 的 26 张实机截图与 4 支短片选取，并补录动态流程：首页「测试看板」、新建项目/环境与安全卡片（隐去凭据）、生成用例关键镜头、运行地图与步骤回放、失败分析/洞察；录制规范：1920×1080 或 2560×1440、30/60 fps CFR、演示项目/干净数据、隐藏书签栏与系统通知。根目录两段 2026-12-23 录屏是 TestSprite 竞品参考，不得用于 Reintest 成片。
- **旁白、字幕与音乐**：中文终稿（按 3–3.5 字/秒，60 秒约 180–210 字、90 秒约 270–310 字）；正式片建议真人录音（48 kHz WAV）或 HeyGen Voice Turbo；字幕由 `transcribe --language zh --model medium` 生成后人工校对，术语以 `packages/docs/web-portal/concepts/key-terms.md` 为准；1 首科技/克制电子 BGM（确认商用授权；Openverse CC BY 需署名）+ 5–8 个转场/点击/成功音效（内置 19 个 SFX 或自备）。所有能力名、数字、文案须对照当前产品与文档。

| 阶段 | 内容 | 估算（首次 / 后续） |
|---|---|---|
| P0 环境与流程预研 | 安装 skills、`doctor --json`、模板 demo、验证中文字体/TTS/转写、测 1080p 渲染速度 | 0.5 天（一次性） |
| P1 素材与脚本 | 镜头清单、切/重录 3–4 段关键 UI、旁白稿、BGM/SFX、品牌元素 | 0.5–1 天 |
| P2 概念验证片（30–60 秒） | 3–4 场景、基础动效、字幕/配音、`lint/check/snapshot`、draft 渲 | 0.5 天 |
| P3 正式片（60–90 秒） | 完整 7 段、精细动效、2–4 轮审片、`looks` 终渲 | 1–2 天 |
| P4 衍生与交付 | 9:16/短版裁切、封面帧、可选 4:4:4 母版、归档 | 0.25–0.5 天 |
| **合计** | | **首支含 P0 约 3–5 人日；后续每支 2–3 人日（注：据调研底稿 §5.5 外推，需 POC 实测校准）** |

## 4. 使用教程视频方案

### 4.1 系列与文档映射

| 集 | 标题（示例） | 对应产品流程 | 时长 | 主要关联文档（`packages/docs/web-portal/`） |
|---|---|---|---|---|
| 0 | 2 分钟总览：Reintest 是什么、能做什么 | 首页 → 输入目标 → 生成用例 → 运行 → 回放/结果 | 1.5–2.5 min | `getting-started/{overview,quickstart}.md`、`concepts/testing-lifecycle.md` |
| 1 | 上手：创建项目、环境与角色凭据 | 新建项目 / 环境 / 安全卡片录入凭据 | 3–5 min | `core/web/new-project-setup.md`、`core/web/pending-cards.md`、`project-settings/environments.md` |
| 2 | 用自然语言生成测试用例 | 对话输入目标 → 探索 → 行为证据 → 清理验证 → 计划提案 → 应用 | 6–10 min | `core/web/{agent-chat,exploration-notes,behavior-evidence-cleanup,test-plan-proposal,managing-test-cases,test-case-contract}.md` |
| 3 | 运行测试、回放证据与失败分析 | 运行 → 列表/地图/调度 → 步骤回放 → 失败分析/修复 → 重跑 | 4–6 min | `core/web/{runs-and-views,step-replay,rerun-and-failure-heal}.md` |
| 4 | 质量看板与洞察 | 首页测试看板、项目果园、项目洞察 | 2–3 min | `results/{dashboard,insights}.md` |
| 5 | 进阶（按需）：多角色/多环境、测试列表与排期 | 视功能成熟度与文档落地情况决定 | 3–5 min | `concepts/permissions-and-visibility.md`、`project-settings/environments.md` |

> 截至本次检查（2026-12-30），`packages/docs/web-portal/` 有 39 篇正文页 + `README.md`（共 40 个 Markdown 文件），并配套 `assets/screenshots/`（26 张）与 `assets/videos/`（4 支短片），应用内文档站点已由 `pnpm docs:build` 生成到 `packages/docs/dist/`，再由前端 Vite 插件挂载到 `/docs/`；教程章节映射以当前文档为准。

### 4.2 重点单集章节设计

**第 2 集「用自然语言生成测试用例」（约 7 分钟）**

| 章节 | 时长 | 章节目标 | 录屏内容与操作步骤 | 叠加标注 / 字幕 / 章节卡 |
|---|---|---|---|---|
| 0 开场 | 0:00–0:20 | 展示最终成果，建立预期 | 计划页签与测试用例列表的结果镜头（用 `packages/docs/web-portal/assets/screenshots/test-plan-proposal.webp` / `test-cases.webp` 或补录） | 章节卡「第 2 集 · 生成测试用例」；1–2 秒结果钩子；首帧不空 |
| 1 新建项目与描述目标 | 0:20–1:40 | 说清入口与输入方式 | 侧栏「最近项目」→「新建项目」→「粘贴应用地址或描述你想测试的内容」→ 确认卡「创建项目」→ 项目页 | `ui-focus-zoom` 推近输入框与确认卡；`marker-highlight` 标关键按钮；字幕强调「先确认再创建」；章节卡 |
| 2 Agent 探索真实页面 | 1:40–3:10 | 理解探索与探索笔记 | 对话输入测试目标；右侧「探索」页签展示实时画面、`Exploration Notes`、「已打开页面」「已读取页面」；步骤卡「记录应用清单」；等待段 2–4× 快进并标「×4 加速」 | `browser-device-stage` + `ui-focus-zoom` 到探索笔记；`hw-callout-circle` 圈出关键页面/实体；字幕按 `key-terms.md` 用词；章节卡 |
| 3 行为验证与清理闸门 | 3:10–4:40 | 解释为何先验证、清理再写用例 | 步骤卡「记录行为证据」「记录清理验证」「读取测试设计进度」；展示 `verified/partial/blocked/missing`、`${TIMESTAMP}` 前缀与清理后复查；说明覆盖缺口或清理 pending/stale 会拦截提交 | `flowchart` 叠加「探测 → 清理 → 起草」；`marker-checklist-card`；字幕强调「只有 verified 行为能引用」；章节卡「3 · 行为证据与清理闸门」 |
| 4 审阅并应用用例提案 | 4:40–7:10 | 学会审阅 diff 与应用，处理阻塞并引导下一集 | 计划变更卡「{N} 条测试变更待应用」→「计划」页签看提案与 diff →「仅应用」或「应用并运行 {N} 条测试」→「测试用例」页签查看应用结果；提示写用例规则（通过标准/步骤/清理断言）；演示 blocked/覆盖缺口提示读法，片尾预告下一集「运行测试与回放证据」 | `ui-focus-zoom` 到 diff/勾选/按钮；`inline-highlight` 标关键差异；字幕提示「确认前不改动现有用例」；`marker-checklist-card` 常见问题 + `cta-lockup` 片尾；章节卡 |

**第 3 集「运行测试、回放证据与失败分析」（约 5 分 30 秒）**

| 章节 | 时长 | 章节目标 | 录屏内容与操作步骤 | 叠加标注 / 字幕 / 章节卡 |
|---|---|---|---|---|
| 0 开场 | 0:00–0:20 | 展示运行结果全貌 | 运行详情地图视图 + 通过/失败状态真实镜头（用 `packages/docs/web-portal/assets/screenshots/run-map.webp` 或补录运行中的真实地图） | 章节卡「第 3 集 · 运行与回放」；1–2 秒结果钩子；首帧不空 |
| 1 发起运行与确认环境 | 0:20–1:20 | 说明运行入口与环境确认 | 「计划」页签「应用并运行 {N} 条测试」→ 环境对话框 →「运行 · HH:mm」页签；切换运行详情「列表视图」「地图视图」「运行调度」 | `ui-focus-zoom` 到环境对话框；`marker-highlight` 标页签；字幕解释三种视图；章节卡 |
| 2 地图视图看执行过程 | 1:20–2:50 | 读懂页面地图与实时活动 | 地图视图：页面节点、迁移边线、扫描带、触摸光标、测试标题药丸、失败红圈/底部信息条与自动运镜；等待段 2–3× 快进；行为细节对照 `docs/optimization/run-map-camera-and-activity-bar.md`（录制前核对当前实现） | `cursor-zoom-follow` 跟随聚焦页面；`browser-device-stage`；`hw-callout-circle` 圈节点/边线；字幕解释「页面」与「操作」；章节卡 |
| 3 步骤回放与元素框选 | 2:50–4:10 | 学会用步骤回放复盘 | 用例详情「预览」页签 → 左侧测试计划、右侧步骤回放/录屏回放 → 逐步查看截图、元素框选、运镜与断言结果 | `ui-focus-zoom` 到步骤列表与截图；`comparison-split` 对比步骤说明与实际画面；`hw-box-label` 标元素框选；章节卡 |
| 4 失败分析与修复 | 4:10–5:50 | 区分失败原因、走修复闭环并引导下一集 | 运行详情头部「让 Agent 看看」→ 查看 `Expected / Actual / Observations / Error / Cause / Fix` → 审阅修复提案并确认 → 验证运行；必要时「重跑失败」「重跑全部」确认是否偶发；片尾引导下一集「质量看板与洞察」与文档 | `hw-callout-circle` 标诊断字段；`marker-checklist-card` 列「先重跑、再看诊断、后应用修复」；字幕提醒修复需确认；`cta-lockup` 片尾；章节卡 |

### 4.3 与 `packages/docs/web-portal/` 的互相引用及通用规范

- **视频 → 文档**：每集片尾和每章章节卡给出对应文档路径/短链（如第 2 集 → `core/web/test-plan-proposal.md`、`core/web/behavior-evidence-cleanup.md`）；简介/置顶评论列章节时间戳与文档链接；术语与界面文案一律以 `concepts/key-terms.md` 与 `packages/docs/web-portal/` 各页为准。
- **文档 → 视频与同源素材**：在相关页（如 `getting-started/quickstart.md`、`core/web/test-plan-proposal.md`、`core/web/runs-and-views.md`）加入「配套视频」链接与时间戳；一次补录同时服务视频与文档（截图/时间码/步骤表共用）；时间码表与术语表回写 `video/scripts/` 与文档对应页。`packages/docs/web-portal/` 现已使用 `assets/screenshots/`（WebP）与 `assets/videos/`（MP4，含配乐与字幕），文档站点支持 `<figure>` 图片/视频；若后续要嵌 GIF/封面帧，封面帧可用 `npx hyperframes snapshot --at <t>` 导出 PNG，GIF 用 `npx hyperframes render --format gif`（或外部工具转换），再放入 `packages/docs/web-portal/assets/` 并运行 `pnpm docs:build`（调研底稿 §6.1、§6.4）。
- **通用规范**：录屏等待 2–4× 快进并显示「×N 加速」角标；点击前镜头到位、光标放大并同帧触发下一状态；关键数字/按钮推近 1.6–2×，1080p 文字 ≥ 26 px 等效；每章 1.5–2.5 秒章节卡；字幕每行 ≤ 21 中文字符并满足 `line_unread`；BGM 压人声以下（`data-fx-carve`、`normalize-audio`）；先出时间码脚本（步骤 | 画面起止秒 | 鼠标目标区域 | 旁白文本 | 字幕关键词 | 加速倍率 | 是否需特写/重录 | 脱敏项）再录屏与做工程（调研底稿 §6.3–6.4）。

## 5. 运行前提、风险与本地健全性检查

### 5.1 本地健全性检查（2026-12-30 本机复核；命令/性能来自官方文档与调研底稿，未跑通完整渲染，POC 首步 `doctor --json` + 最小渲染校准）

| 检查项 | 结果 | 判定 |
|---|---|---|
| Node.js | `v24.13.0`（CLI/engine/producer 要求 `>=22.19.0`） | 满足 |
| npm | `11.6.2` | 可用 |
| FFmpeg / FFprobe | `/opt/homebrew/bin/ffmpeg` 8.1；ffprobe 可用；CLI 测试基线 8.1.2（仅差补丁号） | 预计可用，需 `npx hyperframes doctor --json` 确认（需实测） |
| npm 包元数据 | `hyperframes@0.10.82`，Apache-2.0，`engines.node >=22.19.0`，解包 29,203,336 bytes（约 27.9 MiB） | 满足（`npm view` 实测） |
| 磁盘空间 | 可用约 181 GiB；首次下载 `chrome-headless-shell` 需预留约 512 MB（源码常量） | 满足 |
| 两段 `.mov` 元数据 | ffprobe 复核：H.264、2302×1290、容器标称 59.94 fps、实际 VFR（均帧约 52.1 / 53.6 fps，含丢帧间隔）、1026.33 s / 336.85 s、无音轨；抽帧确认为 **TestSprite 竞品参考录屏**，非 Reintest | 已确认；不用于 Reintest 成片 |
| `npx hyperframes` CLI / `doctor` / Chrome 下载 / 实际渲染 / TTS / 转写 | `npx -y hyperframes@0.10.82 --version` 成功输出 `0.10.82`；`doctor --json` 被环境权限策略拦截，Chrome 下载、完整渲染、TTS 与转写均未执行 | 版本可获取；渲染/中文链路需实测 |

### 5.2 依赖、性能与 macOS 支持

| 项 | 事实/数字 | 依据与备注 |
|---|---|---|
| Node / FFmpeg / 入口 | Node ≥ 22.19.0；`npx hyperframes ...` 为标准入口；FFmpeg/FFprobe 渲染必需（`doctor` 检查，CLI 测试基线 8.1.2） | `packages/cli/package.json`、`packages/cli/src/commands/doctor.ts`、`docs/faq.mdx` |
| 无头浏览器 | 首次 `check/preview/render` 自动下载固定版 `chrome-headless-shell`；也可用系统 Chrome 或 `HYPERFRAMES_BROWSER_PATH`；`npx hyperframes browser ensure` 可预装；下载+解压约 512 MB | `packages/cli/src/browser/manager.ts`、调研底稿 §4.1 |
| 可选本地模型 | Kokoro TTS ~311 MB；Whisper 按需（tiny.en…large-v3）；Parakeet ~640 MB（不含中文）；u2net 抠像 | `docs/packages/cli.mdx`、`packages/cli/src/tts/manager.ts` |
| macOS | 全平台支持；渲染走 screenshot 捕获 + `--disable-partial-raster`；确定性有 macOS 像素级单测 | `docs/concepts/determinism.mdx`；实际耗时需实测 |
| 渲染性能（官方数字） | 300 帧 1920×1080 合成 **9.8 秒**（约 30.6 输出帧/秒）；「30 秒成片 1–2 分钟渲染完」 | `docs/faq.mdx`、`skills/hyperframes-cli/SKILL.md` |
| 规格放大代价 | 4K 每帧约慢 4×、文件大 3–5×；60fps 帧数翻倍；`--chroma-subsampling 444` 文字/UI 合成约 2×、全幅素材约 3.5×（仅作母版，播放器兼容有限） | `docs/guides/rendering.mdx`；**本项目 60–90s 1080p30 估算 1–3 分钟，需实测** |
| 确定性 | 同机同输入同输出；跨机/严格复现用 `--docker`（锁 Chrome/字体/FFmpeg；Linux 容器要求 `/dev/shm` ≥ 256 MB，doctor 建议 512m，CLI Docker 渲染默认传 `--shm-size=2g`）；motion blur 与首次渲染 lazy tween 为已知例外 | `docs/concepts/determinism.mdx`、`packages/cli/src/commands/doctor.ts`、`packages/cli/src/utils/dockerRunArgs.ts` |
| 默认输出 | 1920×1080、30 fps、`--quality looks`（CRF 16）；`draft` 更快审片；支持 MP4/MOV/WebM/GIF/PNG 序列/HLS | `packages/cli/src/commands/render.ts`、`docs/guides/rendering.mdx` |

### 5.3 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 版本高速迭代（0.10.x 日更） | 命令/契约变化，教程/脚本失效 | 固定 `hyperframes@0.10.82`（或 plugin-cli `--cli-version`）；升级前跑 POC 回归；工程内记录版本 |
| 中文链路 | 未内置简体中文字体（会回退/报 lint `font_family_without_font_face`，官方 frame 预设用 Noto Sans SC 作 CJK 搭配）；CLI 内置/`--list` 默认列表仅 1 个中文女声 `zf_xiaobei`（Kokoro 共 54 音色/8 语种，可用 `--voice` 指定其他中文/男声音色 ID，需实测）；Whisper 默认英文模型且对专有名词易错；Parakeet 不含中文；CJK 字幕约 21 字/行 | 自备可商用中文 woff2 并 `@font-face`（渲染需实测）；`transcribe --language zh --model medium` 后 `--to srt` 人工校对再回填（正式片可 `large-v3` 或外部 API）；正式片优先真人旁白或采购 TTS（Kokoro 仅样片；Voice Turbo 免费额度需核实） |
| Agent 写作质量不稳定 | 初版落套路（三卡/标题压图/角落 Logo）；timing/构图需人审 | 强模型 + 明确 `SPEC.md` + 强制 `check`/`snapshot --review`/`REVIEW.md`；预留 2–4 轮人审迭代；官方基准显示开源与闭源差距缩小但 finish 仍是顶级模型更好 |
| 学习曲线/契约密度 | 12 条硬契约 + 数十条 lint；手写易踩 `data-start`、时间线注册、字体、路径等坑 | 依赖 skills + `check --json` 的 `Fix:` 行；无 GSAP 时间线需 `data-no-timeline` 否则每次多等 45 秒；场景 host id 必须与 `data-composition-id` 一致 |
| 云功能与隐私 | `cloud render` 上传工程 ZIP；超过 190 MiB 可能把大媒体链接为公开 HeyGen URL；托管 MCP/Studio 云端会上传素材 | **统一本地渲染**；不使用云渲染/托管 MCP/Studio 云端处理内部录屏；关闭遥测（`npx hyperframes telemetry disable` 或 `HYPERFRAMES_NO_TELEMETRY=1`/`DO_NOT_TRACK=1`；默认 PostHog US，不发工程内容/路径/视频） |
| 许可与商用 | 框架 Apache-2.0，但字体、BGM、SFX、图片、录屏中的第三方内容各自保留许可；Openverse 需署名 | 建立素材授权清单；中文字体、音乐、Logo 用法经法务确认；按许可署名 |
| 素材与产品版本漂移 | 现有截图/文档短片为 2026-12-30、文档为 2026-12-30；界面更新后教程过期 | 抽帧核对；教程与产品版本写入工程 `SPEC.md`；改版后只重录变化段落并局部重渲 |
| 维护成本 | 工程/片段/缓存随章节增长；渲染缓存可能数 GB | 按章节拆 composition；`clean` 清缓存；原始大录屏不进 Git（LFS/网盘）；`snapshot --range/--composition` 局部审片 |
| 录屏质量/隐私 | 脏数据、旧界面、通知弹窗、凭据进入成片 | 演示账号+干净数据重录关键镜头；脱敏清单逐镜头核对；宣传片与教程片均走审片门 |

## 6. 替代方案简述

| 方案 | 定位 | 适合什么 | 对本项目的取舍 |
|---|---|---|---|
| **HyperFrames**（本报告） | Apache-2.0；HTML + `data-*` + GSAP；Agent skills 驱动；逐帧确定性渲染；CLI/浏览器编辑器 | 真实 UI 包装宣传片、章节化教程、可版本化/可批量/带质量门的团队视频流水线 | **选它**：宣传与教程的核心视觉、字幕、音频、检查齐全；中文需自备字体/配音；长录屏需外部粗剪 |
| **Remotion** | React 组件视频框架，headless Chrome + FFmpeg，生态成熟 | 团队重度 React/TypeScript、愿按公司规模购买商用许可、需要 React 组件生态 | 官方对比：Remotion 10 个 TS 文件 1,037 行、装约 950 MB 依赖、12m30s；HyperFrames 4 个 HTML 822 行、无依赖、11m50s；Remotion 许可仅个人/≤3 人公司免费，更大公司商用需付费（`docs/guides/hyperframes-vs-remotion.mdx`）。不作首选 |
| **Motion Canvas** | TypeScript 程序化动画库（Canvas/2D），主打演示性/数学动画 | 纯程序化插画、原理动画、代码演示动画 | 不以真实录屏合成为核心，音频/字幕/转场/调色管线弱；不作主工具（调研底稿 §8） |
| **剪映 / CapCut** | GUI 多轨剪辑，模板/自动字幕/配音/踩点 | 长录屏粗剪、快速出片、非技术同学审片/微调 | 动效与品牌一致性弱、模板味重、非代码工程不可版本化/批量/自动检查；**推荐组合**：剪映/ffmpeg 粗剪 → HyperFrames 包装与终渲；AI 功能条款与内部数据合规需确认 |
| **HeyGen Studio**（托管版 HyperFrames） | 商业网页/桌面 app：内置 agent、素材库、云渲染、聊天式编辑 | 不想碰终端/CLI 的营销或非技术同学；需要 HeyGen 曲库/语音/生成模型 | 需 HeyGen 账号，部分能力走 credits、Pro 才含 Reverse/Reference/云导出；内部录屏上云有顾虑；工程可导出后回本地渲染。**仅作可选审片/辅助，不作内部主路径** |
| **After Effects / Premiere / OBS / Screen Studio** | 行业标准后期 / 纯录屏工具 | AE 适合重特效/多机位品牌片；OBS/Screen Studio 适合极简口播与原始素材采集 | AE 学习与成本高、不适合 Agent 自动化；纯录屏无字幕/动效/质量门/多版本，改版即重录。定位为**素材来源或高上限备选**，不是本项目生产管线 |

**选型结论**：采用 **HyperFrames（Git 管理的 Agent 驱动工程）+ ffmpeg/剪映做长录屏粗剪** 的组合；Studio 桌面版/浏览器编辑器仅作可选审片微调；不采用云渲染/MCP 处理内部素材；不为宣传片迁移到 Remotion。

## 7. 推荐下一步与验收标准

### 7.1 分阶段下一步

1. **阶段 0：环境与验证（0.5 天，一次性）**：建立 `video/`（或独立 repo `reintest-video/`；原始大录屏不进 Git）；固定 `hyperframes@0.10.82`；安装 skills（Codex：`npx hyperframes skills update`；Claude Code：插件市场）；`doctor --json` 保存输出并关闭遥测；跑最小模板 `npx hyperframes init demo --skip-skills` + 中文字体 + 1 段录屏 → `lint`/`check --json`/`snapshot --at 1,3`/`render --quality draft`，记录耗时、worker 数、capture 模式与内存峰值（需实测）；验证中文 `transcribe --language zh --model medium` 与 `tts ... --voice zf_xiaobei` 及其他中文音色 ID 试听，定旁白路线。
2. **阶段 1：30–60 秒 POC（0.5–1 天）**：用 `packages/docs/web-portal/assets/` 的实机截图与短片（或补录 2–3 段真实 Reintest 流程），做「Hook → Reveal → Proof → CTA」4 场景；加中文标题、动效、光标标注、BGM、试音旁白与字幕；产出工程 + `SPEC.md` + `REVIEW.md` + 1080p30 `looks` MP4 + 1 页实测记录。
3. **阶段 2：补录干净 UI 素材（0.5–1 天）**：统一 1920×1080 或 2560×1440、30/60 fps CFR、演示项目/账号、干净数据、关闭通知与书签栏；覆盖首页测试看板、新建项目/环境/安全卡片、生成用例全流程、运行（地图/步骤回放/失败分析）、洞察/结果；准备脱敏清单与时间码脚本，可同时产出文档截图/封面帧。
4. **阶段 3：定稿旁白/字幕/音乐并制作宣传片（1.5–2.5 天）与教程试点（2–3 天）**：先定稿旁白（真人优先；POC 用 Kokoro；外采评估 HeyGen Voice Turbo/ElevenLabs 等）、字幕校对与 BGM/SFX 授权；宣传片按 §3.2 七段迭代 2–4 轮；教程优先做第 2 集「生成用例」（与文档的 generate-cases 短片对应，优先补录完整流程），沉淀 `brand-kit` 后再批量做其余集；把「新录屏 → 时间码表 → ffmpeg 切片段 → 工程 → lint/check/snapshot → 审片 → 渲染 → 校验」固化为脚本与模板，并与 `packages/docs/web-portal/` 同步引用。

### 7.2 建议的 `video/` 目录与渲染脚本

```text
video/
  README.md                  # 流程、版本锁定、素材授权记录、渲染命令
  brand/                     # logo/、fonts/（可商用中文 woff2）、colors.md、brand-kit 模板
  recordings/                # 原始录屏（大文件不进 git，LFS/网盘）
  clips/                     # 切好的 5–20s H.264 MP4 片段
  audio/{vo,bgm,sfx}/        # 旁白、背景音乐、音效
  scripts/                   # 时间码表、旁白稿、cut-clips.sh、render.sh、校验脚本
  projects/promo-90s/        # index.html、compositions/*.html、assets/、SPEC.md、REVIEW.md
  projects/tutorial-02-generate/  # 按章节拆 compositions/
  renders/                   # draft/looks 成片、封面帧、SRT（按需 gitignore）
```

```bash
# 1) 切片段（示例）
ffmpeg -ss 00:00:12 -i "video/recordings/reintest-generate-1080p30.mp4" -t 14 \
  -vf "scale=1920:1080:flags=lanczos,fps=30" \
  -c:v libx264 -crf 16 -preset medium -an video/clips/gen-01.mp4
# 2) 检查与看画面（在工程目录内）
npx hyperframes@0.10.82 lint && npx hyperframes@0.10.82 check --json | tee check.json
npx hyperframes@0.10.82 snapshot --review
# 3) 渲染与校验
npx hyperframes@0.10.82 render --quality draft --output ../../renders/poc-draft.mp4
npx hyperframes@0.10.82 render --quality looks --output ../../renders/poc-1080p30.mp4
ffprobe -v error -show_entries format=duration:stream=codec_name,width,height,r_frame_rate,channels -of json ../../renders/poc-1080p30.mp4
npx hyperframes@0.10.82 audio ../../renders/poc-1080p30.mp4 --json
# 4) 中文转写 / 字幕（先导出校对，再回填）
npx hyperframes@0.10.82 transcribe video/clips/gen-01.mp4 --language zh --model medium --to srt -o video/clips/gen-01.srt
```

> `init --video` 默认自动 Whisper 转写，纯录屏片段可加 `--skip-transcribe`；超时场景用 `render --background`；`npx hyperframes` 在自有可信工程中运行；外部不可信工程使用 skills 的 plugin-cli 启动器（调研底稿 §9.3、§7.2）。

### 7.3 验收标准

- **POC（30–60 秒）**：`lint` 0 error、`check --json` 0 error（warning 逐条说明）；中文字体正常（无回退/豆腐块）；`snapshot --review` 无 P0、P1 ≤ 3 且已记录；成片 30–60 秒、1080p30，首帧非空、无 >3 秒静止、无 `line_unread`/`text_box_overflow`/`contrast` 失败；关键画面为真实 UI，无虚假按钮/数据；`ffprobe` 参数与工程一致；`audio --json` 有声且无削波；渲染 1080p30 耗时 ≤ 3× 片长（记录实际值）；3 人盲看能说对「产品是什么 / 解决什么问题」，至少 1 条修改意见闭环。
- **正式宣传片（60–90 秒）**：时长 60–90 秒（±3 秒）、1080p ≥ 30 fps；响度归一（如 −14 至 −16 LUFS，`normalize-audio`/`audio --json` 复核）；字幕无错别字/术语错误（对照 `key-terms.md`）；每句卖点/数字可回溯到当前产品功能或可复核数据，无假按钮/假 dashboard，脱敏通过；关键动作光标与结果同帧，文字 ≥ 26 px 等效，无 `dead_stretch`/`blank_span`/`first_frame_empty`，Logo/CTA 停留 1.5–3 秒；工程有 `git tag` + `SPEC.md` + `REVIEW.md` + 素材授权清单，可复现（同机或 `--docker`）。
- **教程每集**：时间码脚本每步在成片有对应画面与字幕，旁白与动作逐句抽检 10 处偏差 ≤ 0.3 秒；章节结构完整（章节卡/进度/片尾预告）；1 名未接触产品的同事按片操作首次通过率 ≥ 80%（或记录差异并修正）；字幕中文术语 100% 正确、无截断、提供 SRT；`lint`/`check` 0 error、`snapshot --review` 无 P0、无 `first_frame_empty`/`dead_stretch`/`line_unread`，旁白清晰压过 BGM（`audio --json` 复核）；每集独立 MP4 + 文档链接/时间戳/截图同步归档。

### 7.4 待决策项

1. **旁白路线**：真人配音（正式片推荐）vs HeyGen Voice Turbo（免费额度有限）vs 本地 Kokoro（免费；CLI 默认列表仅 1 个中文女声 `zf_xiaobei`，Kokoro 共 54 音色可通过 `--voice` 指定其他中文/男声音色 ID，需实测；POC 可用）。
2. **是否开 Pro**：仅为宣传/教程片**不需要**；仅当需要 Reverse-any-video/Style templates/Studio Reference 或大量云渲染时考虑（$25/月）。
3. **是否投资补录/重录**：是否补录 Reintest 真实流程视频（1920×1080 或 2560×1440、30/60 fps CFR、干净数据）；现有 `packages/docs/web-portal/assets/` 的 26 张截图与 4 支短片是否满足镜头需求。注意根目录两段 2026-12-23 录屏是 TestSprite 竞品参考素材，不可用于 Reintest 成片；建议至少补录一套「干净版」关键流程，供宣传、教程与文档共用。
4. **成片规格与投放平台**：1080p30（默认推荐）vs 60fps/4K；教程是否制作 4:4:4 母版；平台（官网/B 站/公众号/YouTube）决定字幕、响度、画幅与时长。
5. **工具边界**：是否允许用剪映/ffmpeg 做长录屏粗剪；是否接受 Git 管理的视频工程（建议独立 repo）；审片负责人与质量门（`check --json` + `snapshot --review` + 人工 P0/P1）。

## 8. 依据与来源

- 调研底稿：`/tmp/reintest-docs/research/hyperframes.md`（含 2026-12-30 的 GitHub API、npm、定价页抓取、`ffprobe` 与源码摘录）；本机复核命令：`node --version`、`npm --version`、`ffmpeg -version`、`ffprobe` 检查两段 `.mov`、`df -h`、`npm view hyperframes@0.10.82 version license engines.node dist.unpackedSize`。
- 源码/文档核对：`/tmp/reintest-docs/hyperframes-src`（`README.md`、`docs/faq.mdx`、`docs/concepts/determinism.mdx`、`docs/reference/html-schema.mdx`、`docs/packages/cli.mdx`、`docs/guides/{with-codex,with-claude-code,hyperframes-vs-remotion,rendering}.mdx`、`docs/prompting/editing-existing-videos.mdx`、`skills/hyperframes/SKILL.md`、`skills/hyperframes/references/types/{launch,explainer}.md`、`skills/hyperframes/references/story.md`、`packages/cli/package.json`、`packages/cli/src/tts/manager.ts`、`packages/cli/src/browser/manager.ts`）。
- 官方链接：<https://github.com/heygen-com/hyperframes>、<https://hyperframes.heygen.com/>、<https://hyperframes.studio/pricing>、<https://hyperframes.heygen.com/examples>。
- 项目内相关文件：`packages/docs/web-portal/README.md`、`packages/docs/web-portal/getting-started/{overview,quickstart}.md`、`packages/docs/web-portal/concepts/{key-terms,testing-lifecycle}.md`、`packages/docs/web-portal/core/web/*.md`、`packages/docs/web-portal/results/{dashboard,insights}.md`、`docs/optimization/run-map-camera-and-activity-bar.md`、`frontend/src/styles.css`、根目录 `录屏2026-12-23-生成用例.mov` 与 `录屏2026-12-23-运行测试.mov`（抽帧确认是 TestSprite 竞品参考录屏，非 Reintest 素材）、`packages/docs/web-portal/assets/{screenshots,videos}/`、`packages/docs/scripts/build-docs.mjs`。
