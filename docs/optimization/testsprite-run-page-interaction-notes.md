# TestSprite「运行测试」页面交互细节记录

记录时间：2026-12-22（基于 Invoice Ninja Demo 历史运行 `cece3a06-04e9-4db5-99c0-82356f5f029d` 的实际页面交互与截图，不执行新的运行）。

## 1. 页面骨架

右侧面板是一个可滚动的运行详情页：

1. 顶部工具栏：`Back` / `Forward` 按钮、面包屑式运行描述 `Manual · on default · 1w ago`。
2. 运行摘要卡片（滚动后可见）：
   - 一句话摘要：`TestSprite ran 11 tests on Dec 11, 12:33 PM. 7 passed and 4 need you.`
   - 指标行：通过率 `64% Pass Rate`、`7 Passed`、`4 Failed`、`0 Blocked`、`11 Total`。
   - 失败提示区：标题 `4 tests failed` + 失败原因摘要 + 操作按钮 `Re-Run`（带下拉）、`Have the Agent Look`、`Connect GitHub CI/CD`、`View Report`。
   - 提示条：`The list below shows results from this run, not each test's latest.` + `Edit tests →`。
3. 视图切换 Tab：`List View` / `Map View`（当前选中 Tab 有浅灰胶囊背景）。
4. 主内容区：
   - Map View：全屏点阵画布 + 顶部左侧缩放控件 + 右侧悬浮的 `Tests` 面板（或页面详情面板）。
   - List View：按用例分组的结果列表（与右侧 Tests 面板同一套分组/状态/失败摘要语义）。

## 2. Map View 画布与控制

- 画布背景是浅色点阵网格（dot grid），铺满右侧主内容区。
- 左上方垂直排列 3 个方形按钮：
  - `−` Zoom out
  - `+` Zoom in
  - `⤢` Fit the map（自动适配全部节点）
- 画布支持拖拽平移、滚轮缩放；缩放后节点截图、路径标题、计数文本一起放大。
- 画布上按页面节点排布（类似分层/网格自动布局）：
  - 每个节点上方显示页面路径或弹层标题（如 `/clients`、`/clients/create`、`Invoice Ninja Demo: Clients`、`/settings/tax_settings`）。
  - 节点主体是页面截图缩略图；截图上叠加元素框选（青色/紫色/蓝色细线框，表示该页面被操作过的元素）。
  - 节点下方显示统计：`1 test · 4 touches`、`11 tests · 56 touches`；有失败时额外显示红色 `3 failed here · 7 tests · 7 touches`。
  - 起始节点左侧标注 `start · 4` / `start · 7`。
  - 节点之间用平滑曲线连接（默认浅绿/灰色，失败路径为红色；曲线沿节点左右两侧连接）。
- 节点交互：
  - 悬停/点击节点：对应节点高亮（蓝色边框），相连的路径突出显示。
  - 点击节点会打开页面检查面板（见第 4 节），替换右侧 `Tests` 列表；面板左上角有 `< Tests` 返回入口。
- 画布上方可能出现加载提示：`Reading page snapshots · 0/11`（截图异步加载进度）。

## 3. 右侧 Tests 面板

- 面板悬浮在画布右侧，白底圆角 + 细边框，高度撑满内容区。
- 顶部标题 `Tests`，右上角筛选图标按钮。
- 按用例所属分组折叠展示：`Payments`、`Invoices`、`Clients`、`Products`、`Quotes`、`Expenses`，分组标题前有展开箭头。
- 每条测试行包含：
  - 左侧页面缩略图；
  - 状态图标/徽标（通过为绿色对勾，失败为红色叉号）；
  - 测试标题（超长截断）；
  - 副标题：通过项显示 `14 pages`；失败项显示 `6 pages · The test assumes ...`（页面数 + 失败原因摘要截断）。
- 交互：
  - **悬停测试行**：画布按该用例经过的页面路径高亮（路径节点/曲线突出，非该用例的路径变淡），同时相机自动定位/缩放到该路径，方便追踪该用例怎么走。
  - **点击测试行**：在右侧新开一个测试详情 Tab（顶部出现第二个 Tab，如 `Create a client with ...`），原运行 Tab 保留；测试详情显示该用例的计划与结果。
  - 底部固定提示：`Hover a test to trace its path. Click to open its result.`

## 4. 页面检查面板（点击节点后）

点击 Map View 中的页面节点后，右侧 `Tests` 列表被页面面板替换：

- 顶部返回：`< Tests`。
- 标题区：小标签 `Page`，大标题 `/clients`，副标题 `11 tests reached it`、`19 elements touched`。
- 截图区：页面截图上方叠加该页面所有被触碰元素的框选（不同动作/元素框颜色不同，框内可带编号/高亮）。
- `Touched here` 区块：数字编号列表，逐项展示：
  - 操作/元素名称，如 `Filter field`、`"New Client" link`、`"Lifecycle: Active"`、`Click an element`、`"Products" link`；
  - 右侧出现次数，如 `×8`、`×11`、`×1`；
  - 超过折叠数量时显示 `View All 19 ∨`。
- `Arrived from` 区块：展示进入该页面的来源：
  - 来源页面路径（如 `/dashboard`、`/invoices`、`/payments`、`/clients/kQBeXWdyK8`）；
  - 右侧触发的操作/链接文案（如 `Click 'Clients' link`）；
  - 多来源时支持展开/滚动。
- 该面板让“探索过程”直接落到地图节点上，不再需要单独的探索过程 Tab。

## 5. 测试详情 Tab（点击右侧测试行后）

点击测试行会在右侧新开测试详情 Tab，顶部有测试名（如 `Create a client with contact and address`），布局：

- 顶部状态条：当前查看历史版本提示 `Viewing a past version. Editing is off while you look at history.`，右侧 `Latest run` + `Passed` + `Back To Latest`。
- 标题行：状态徽标（`✕ Failed` 或 `✓ Passed`）+ 用例标题。
- 左栏 `测试计划`：
  - 步骤数（`13 steps`）、Priority（High/Medium/Low）、Goal（可展开 `Show more`）、按编号展示的步骤列表。
- 右栏：
  - Tab：`Preview`、`Code`、`History N`。
  - `Preview`：视频/回放区域（实际运行记录后显示录像/回放与步骤时间线；历史版本无录像时显示 `No runs yet. Run the test to watch it here, step by step.`）。
  - 下方 Tab：`Analysis`、`Run log`；失败详情会展示 `Expected` / `Actual` / `Observations`、`Run Details`（Desktop 1920 × 1080）及操作按钮 `Find the Cause` / `Find a Fix` / `Create Bug Ticket`。
  - `Analysis`：运行后显示分析结果；`Run log`：逐步运行日志。
- Tab 可关闭；打开测试详情不会替换运行 Tab，而是作为并列 Tab 保留。

## 6. Reintest 对照检查清单（查漏补缺用）

- [x] 运行页 Header：摘要句、通过率、Passed/Failed/Blocked/Total、失败摘要、操作按钮、提示条。
- [x] `List View` / `Map View` 双 Tab，默认 Map View。
- [x] 地图左侧 `− / + / Fit` 控件、点阵背景、曲线连线。
- [x] 地图节点：页面路径、页面截图、元素框选、`tests · touches`、`failed here`、`start · N`。
- [x] 地图节点悬停/点击高亮与路径追踪（右侧列表 hover 联动）。
- [x] 点击地图节点打开页面检查面板：`< Tests`、页面统计、截图框选、`Touched here` 编号/次数/View All、`Arrived from` 来源/动作。
- [x] 右侧 Tests 面板：分组折叠、状态图标、pages/失败摘要、筛选、hover 联动、点击打开并列测试详情 Tab。
- [x] 测试详情 Tab：历史提示栏、Preview 录屏/回放、Code、History、Analysis、Run log、失败 Expected/Actual/Observations。
- [x] 移除 Reintest 运行页的「探索过程」独立 Tab（探索信息并入地图节点/页面检查面板）。
- [x] 地图节点截图层叠加页面**全量可交互元素**细线框（grounding `pages[].elements`，过滤 `inViewport`），并合并被操作元素框；运行中活动页面节点高亮，底部深色活动胶囊显示当前测试/动作/耗时。

## 7. List View 细节（补充实测）

- Tab 下方工具行：左侧 `Search Tests` 搜索框（带放大镜图标），右侧漏斗筛选按钮。
- 表格列头：`Run Status`（运行状态徽标列）、`Test`（测试名）、`Priority`（右对齐优先级）。
- 按用例分类分组，每个分组头是一整行可折叠条：
  - 全部通过时浅绿底色，有失败时浅红底色；
  - 左侧展开箭头 + 分组名，如 `Clients`；
  - 右侧统计 `2 tests · 1 passed` / `2 tests · all passed`；
  - 最右侧一条细进度条（全部通过为绿色，有失败为红色）。
- 数据行：
  - 状态徽标：`✓ Passed`（浅绿）或 `✕ Failed`（浅红）；
  - 测试标题；
  - 优先级：圆点 + `High` / `Medium` / `Low`，右对齐。
- 底部：左侧 `25 Rows ∨`，右侧分页 `‹ Previous 1 Next ›`。
- 运行中/待运行在 Reintest 中保留状态文案（通过/失败/运行中/待运行），结构与上述一致。

## 8. 地图卡片点击 / 缩放补充

- 点击地图中的页面卡片：画布只把该节点平滑居中，保持当前缩放比例（不会放大）；同时右侧 `Tests` 面板切换为页面检查面板（`< Tests` 返回）。
- 地图只通过左上角 `+` / `−` / `Fit the map` 或滚轮/双指手势改变缩放；节点点击本身不改变 zoom。
- 右侧测试行悬停仅追踪/高亮路径，不改变页面卡片内容；点击测试行才新开测试详情 Tab。

## 9. 选中卡片聚焦效果（补充实测）

- 点击地图中的页面卡片后：被选中的卡片保持彩色高亮（蓝色边框），画布上**其他卡片整体置灰/半透明**，形成聚焦；与选中卡片相连的曲线保持可见，其余曲线变淡。
- 画布仅把选中的卡片居中，不改变当前缩放比例。
- 右侧页面检查面板打开；点击面板顶部返回后取消聚焦，所有卡片恢复正常颜色。

## 10. 竞品完整录屏逐帧分析（2026-12-22）

源文件：`/Volumes/ssd/projects-work/reintest/录屏2026-12-11 12.33.53.mov`（343.4s，1306×1246，60fps）；用 ffmpeg 按 1fps 抽取 `/tmp/ts_video_frames/f_001.jpg … f_343.jpg` 并逐阶段查看。

| 时间 | 画面/交互 | 结论 |
|---|---|---|
| 0–15s | 用例列表页，点击 `Run All` 启动本次运行 | 运行入口来自用例列表，不是预先生成脚本 |
| 16s | 进入 Map View：点阵画布、动态点状 TestSprite logo、黑色圆角胶囊 `Opening the browsers...`；顶部 `Run: Dec 11, 12:33 PM`；进度 `Running 11 in progress · 0/11 · 08s`；右侧 Tests 面板全部为 running 缩略图 shimmer + 蓝色方块状态 | 启动阶段用品牌加载动画 + 底部活动胶囊 + 右侧实时测试列表占位，画布始终保持基础底色，不出现空白页 |
| 23s | 首个 `/demo` 节点出现，带 `start · N` 徽标；节点截图先显示加载占位，随后填充；节点上叠加当前测试标题 + 秒数的活动胶囊；底部黑色胶囊显示当前测试/动作（如 `... Open /demo`）；右侧出现真实缩略图和 `2 pages · Click 'Clients' link` 副标题 | 节点一出现就有加载占位、活动胶囊与列表行，不等待全部截图加载完成 |
| 26–32s | 相机平滑推进并放大到当前活动页面节点 `/clients/...`；节点高亮描边，截图叠加所有可交互元素的细线框；曲线连接节点；底部胶囊随动作更新；随后相机平滑拉回全览，节点展示 `/demo`、`/dashboard`、`/products`、`/clients` | 相机跟随当前活动页面在“聚焦当前页 ↔ 全览”之间连续滑动；不是每次刷新硬切视口 |
| 32–170s | 活动页面不断变化，相机持续平滑聚焦/平移；已访问节点逐步增多，`tests · touches` 计数与活动胶囊更新；底部活动胶囊持续显示当前测试与动作 | 运行期是持续流式更新，节点/连线/计数按证据增量长出来 |
| 170–290s | 全览节点继续增加，右侧 Tests 面板状态从 running 逐步变为通过/失败；最终相机停在总览 | 结束后保留完整探索地图与逐用例状态 |
| 290–343s | 顶部最终摘要（`64% Pass Rate`、`7 Passed`、`4 Failed`、`11 Total`）与最终全览地图（该录屏为 11 条用例版本；本目标项目为 10 条用例版本，期望 8 passed / 2 failed） | 地图最终视图与摘要、List/Map 切换保持同一运行数据源 |

### 对 Reintest 地图流畅度/白屏的针对性优化

1. **活动页跟随相机（AutoCamera）**
   - 从运行中的最新 touch 推导 `activePage`，以约 800ms 节流 + 900ms `setCenter` 过渡平滑聚焦当前页面节点（约 1.4–1.6x），不再每次刷新全局重算视口；
   - 运行结束平滑回到全览；
   - 节点尚未被 React Flow 测量、容器尺寸为 0 或首帧尚未就绪时自动重试（最多 12 次），避免停留在空/越界视口造成“白屏”；
   - 点击节点卡片仍只居中保持当前 zoom（与竞品一致）。

2. **缩略图缓存，消除刷新闪烁**
   - 复用的 `TouchThumb`/`StepThumb` 改为按 touch/step id 全局缓存 blob URL；新截图加载完成前继续显示上一张已加载图，不再先撤销旧 URL 再等待新图，避免地图节点反复变白/闪烁；
   - 占位使用非纯白 shimmer 动画。

3. **元素框选轻量化**
   - 所有可交互元素框（来自 grounding `pages[].elements`，过滤 `inViewport`）+ 被操作元素框合并渲染为单个 SVG overlay 的 `<rect>`，使用 `vector-effect: non-scaling-stroke` 保持 1px 细线（交互蓝、输入/选择紫、失败红、选中蓝），替代之前每框一个 DOM span，显著降低节点重绘开销且不遮挡页面。

4. **活动胶囊与加载态**
   - 运行中地图底部恢复 `RunActivityBar`，调整为深色圆角胶囊（旋转加载指示 + 当前测试/动作 + 计数/耗时），与竞品录屏一致；
   - 加载/运行切换过程中，地图容器、React Flow pane 和 loader 均保留点阵底色，不出现白底闪屏。

## 11. 运行页右侧测试行 → 并列运行结果详情 Tab

- 点击右侧 Tests 面板/List View 中的测试行，现在会在保留原「运行」Tab 的同时新开一个用例结果 Tab（URL 形如 `/cases/<caseKey>/runs/<executionId>`），直接加载**该次运行**的证据（步骤、touches、失败分析、视频 artifact），而不是只按项目最新 3 次运行猜测。
- 详情 Tab 布局对齐竞品：左栏测试计划步骤，右栏 `预览 / 代码 / 历史 N`，预览区支持 `步骤回放` 与 `录屏回放` 切换，下方 `分析 / 运行日志 / 控制台`；运行时视频 artifact 可直接播放。
- 地图节点点击仍打开右侧页面检查面板（`< 测试`、全量元素框选、`Touched here`、`Arrived from`）。

## 12. 竞品元素框选颜色分类分析（Image #15）

对截图做颜色聚类，并按元素类型抽样核对，颜色不是随机的，而是**按元素角色/交互类型分组**并叠加半透明填充：

| 颜色 | 截图像素簇（近似） | 标记对象示例 | 含义归纳 |
|---|---|---|---|
| 蓝色 | `rgb(40,88,128)` 附近，约 `#2b6791` | 左侧 Dashboard/Clients/Products/Invoices… 导航项、Create/Settings/Documents/Locations 页签、页面内链接 | **导航/链接元素**（`a`、`role=link`、tab 链接） |
| 洋红/粉紫 | `rgb(136,56,112)` 附近，约 `#883870` | Name、Number、Group、Assigned User、Tags、ID/VAT/Website/Phone、Billing/Shipping 输入框、Add to Invoices/CC Only/Valid VAT/Tax Exempt 开关 | **表单输入类控件**（text input / textarea / select / switch / checkbox） |
| 靛紫/蓝紫 | `rgb(88,64,144)` 附近，约 `#584090` | `+ Add contact`、`Billing Address` / `Shipping Address` 按钮、下拉箭头/选择器触发按钮 | **按钮/动作触发器/复合控件触发器**（button / action trigger） |
| 青/蓝绿 | `rgb(8,120,136)` 附近，约 `#087888` | Name 下方高亮线/文本区内部框、First/Last/Email 输入框内框、侧栏 Clients 行附近焦点环 | **聚焦/编辑态或输入框内部高亮**（focus/active-edit 指示；不是独立随机色） |

结论：颜色用于区分“链接导航 / 表单控件 / 动作按钮 / 当前聚焦或输入内部”几类，视觉上统一使用细描边 + 低透明度同色填充，让页面仍可读；具体色值会受暗色遮罩/截图压缩影响。

## 13. 竞品失败判定与运行日志特征（Image #17 + 抓取日志）

抓取的竞品用例详情（QUOTES-001 失败 27 条运行日志、QUOTES-002 失败 29 条运行日志，对应自然语言计划只有 7 / 13 步）与截图表明：

1. **运行日志按实际执行动作/断言记录，不按自然语言步骤数记录**：
   - 一次自然语言步骤会被 Agent 拆成多个浏览器动作（打开页面、点击、输入、滚动、断言…），日志条目数明显大于计划步骤数；预览步骤回放也使用同一套运行轨迹。
   - 与本项目当前实现对齐：左侧测试计划保留自然语言步骤，右侧 Preview/Run log 使用运行时 touches 列表（步骤回放编号 = 动作/断言数）。
2. **中间动作失败不是最终失败**：
   - Agent 在单个动作失败后会重新观察/重试/换定位方式；这些重试不应把用例提前判定失败，也不应显示成最终失败行。
   - 最终状态只在用例执行完所有步骤（或环境/死循环等不可继续）后确定；只有失败步骤的最终断言/动作失败才进入失败原因。
3. **断言失败后仍继续执行后续步骤（含清理）**：
   - QUOTES-001/002 的 Actual 描述中可见：断言发现拼写错误/描述为空后，测试客户仍被成功删除且不再出现在列表；最终失败原因保留最早失败的 Expected/Actual/Observations，而不是被后续清理覆盖或提前终止。
   - 本项目已调整为：断言失败和普通动作步骤失败后继续执行剩余步骤（环境/网络类错误才提前中止），保留首个失败原因，并继续产出后续证据/录屏。
4. **失败展示结构**：
   - `Analysis` 面板按 `Expected` / `Actual` / `Observations` 组织，并可跳转到失败步骤（Show Step N）；`Run Details` 记录视口/环境；状态为 `Test failed` 时才显示失败横幅。
   - 运行中的用例显示运行中/步骤日志，不能因为某次重试失败或步骤尚未完成就显示“测试失败”。
5. **失败用例也必须有录屏回放**：
   - 录屏来自浏览器上下文整段录制，与断言/动作是否失败无关；即使异常中止也要在关闭浏览器前/后提取视频文件并写入 artifact，保证失败用例可回放；前端切换到录屏视图时要保持视频 URL 与当前 runId/caseResultId 对应，不能残留上一个用例的视频。

## 14. 竞品 Map View 排版 / 悬浮高亮逻辑与后台模型反推（2026-12-23 复核）

基于完整录屏逐帧检查（重点帧 177 / 200 / 316 / 336 / 342）与 Image #18：

### 14.1 卡片排版
- Map View 是**按页面跳转深度分列的横向分层图**：`/demo` → `/dashboard` → 各业务列表/创建页 → 详情/子步骤页依次从左到右展开，深度列**不会每 4 列折行/分块**，长链路横向延伸，由画布平移/缩放查看。
- 同一深度列内多个页面卡片纵向堆叠；列内节点居中于公共中轴附近，卡片尺寸统一、列间距与行间距固定，整体形成紧凑网格，而不是每列顶对齐后留下大片空白。
- 节点首次出现时创建卡片（先占位后截图），后续同一 URL 的访问合并到同一节点，并累计 `N tests · M touches`；边按前后 URL 对累积。
- 运行中当前活动页卡片高亮描边，相机平滑聚焦当前页；结束后回到全览。

### 14.2 悬浮高亮 / 置灰
- 测试面板提示“Hover a test to trace its path. Click to open its result.”：右侧悬浮某条测试时，高亮该测试经过的全部页面和连线，其余页面/连线降低透明度。
- 地图卡片悬浮（Image #18，悬停 `/clients/create`）采用对应反向逻辑：该卡片保持高亮，**所有经过该页面的测试所覆盖的页面与边**保持高亮，其余不相关测试的页面卡片和连线置灰；鼠标移出后恢复。
- 点击卡片仍是居中不放大；选中聚焦（点击节点/测试）与 hover 追踪是两套效果，但可以叠加优先级。

### 14.3 从录屏信号反推竞品后台执行逻辑
- 启动阶段出现 `Opening the browsers...`，运行中出现底部活动胶囊 `... in 6 browsers`、顶部 `Reading page snapshot 3/4`、右侧逐测试实时动作副标题（`N pages · <当前动作>`）→ 后台有**有界并发的浏览器会话池**，多条测试同时运行，每条测试独立 browser agent。
- 每条测试执行循环：读取页面快照（DOM/可交互元素/截图）→ LLM 决策下一步动作 → 执行 → 校验/记录 → 推送当前动作与页面快照。节点/边/计数/截图实时流式合并进同一张运行图。
- 运行结束后产出每条测试的 pages 数、状态、失败原因、录屏/步骤回放；失败测试仍继续完成后续清理步骤，最终页面节点保留失败归属。
- 前端 Map View 的深度列布局、悬停追踪、相机跟随全部建立在后台统一事件流（页面访问、跳转边、touch、断言结果）之上，而非前端自行推断。

## 15. 竞品 CLI 设计要点与 Reintest 对照

来源：TestSprite CLI (`test.ts` / `runs.types.ts` / `result/types.ts` / `DOCUMENTATION.md`) 与 Docs（Managing Test Cases / Edit & Rerun / Run Behavior / Auto-Heal）。

| 设计点 | 竞品模型 | Reintest 当前实现 |
|---|---|---|
| 主执行路径 | 自然语言计划步骤 → 运行时 browser agent；Code 只是本次运行记录/审计导出 | 默认 `executionMode=agent`，Runtime Browser Agent 逐步骤 observe→decide→act→verify；Code 页目前按生成脚本或运行时 trace 只读展示，旧 script 模式回退保留 |
| Code 定位 | 只读本次运行记录 | 前端 Code 页只读展示（`<pre>`），runtime trace 明确标注“只读审计”；但 script 回退模式仍可由主 Agent 保存脚本提案作为回退真源，需在文档/开关上显式区分 |
| Plan Step | 区分 `action` / `assertion`，单独维护 pass criterion | `test_case_steps.type` 已有 `action/assertion`，断言由运行时 `run_assertion` 判定；尚无独立结构化 `passCriterion` 字段 |
| 执行策略开关 | “总是使用计划步骤” vs “回放上次记录步骤”显式策略 | 目前只有全局 `REINTEST_EXECUTION_MODE=agent/script`，没有逐用例/运行级的 replay strategy 开关 |
| Auto-Heal | 步骤级复用已成功步骤，仅失效步骤重决策；不覆盖保存的测试定义 | 当前每轮完整重跑所有步骤；主 Agent 修复循环以提案修订自然语言用例/脚本，需用户确认；尚无步骤级检查点复用 |

与竞品对齐 Playwright → browser-use：最初 Runner 运行期引擎为自研 Playwright observe/decide/act 循环（旧 Playwright 引擎），Browser Use 1.0 以 raw CDP REPL + Agent 循环为核心。现已按 15.1 节完成 Browser Use 1.0.12 Agent 框架集成：运行期由 Browser Use Agent 逐步骤决策，原平台证据链（touch/grounding/录屏/元素框选）通过 workspace helper 与 after-cell CDP hook 适配保留。

### 15.1 最新版 Browser Use (1.0.12) 集成实现（2026-12-23）

- 运行测试默认 runtime engine 已从自研 Playwright observe/decide/act 循环切换为 `backend/runner/engine/run_agent_case.py`，内部使用 browser-use 1.0.12 的 `Agent` + `Browser('chromium', headless=True, keep_alive=True)` + raw CDP REPL Agent 框架；Runner worker 的 `runtimeEnginePath` 指向该引擎。
- 每个自然语言 action/assertion 步骤通过 Browser Use Agent 执行（一个 Case 复用 Agent/REPL，`add_new_task` 推进步骤），`finish(success=true/false)` 返回步骤/断言结论。
- 平台证据链通过两级 hook 保留：
  - 在 Agent workspace `.browser-use/agent-workspace/agent_helpers.py` 中包装 browser-harness helpers 并追踪 `_send`，记录 click/fill/type/press/scroll/goto 等语义动作及匹配元素；
  - 通过自定义 `Browser` 子类注入 `REINTEST_BU_TRACE` 环境变量，并利用 browser-use 的 after-cell 回调，在每个 Python cell 后通过 CDP 抓取页面截图、可交互元素清单、URL/title、toast，实时输出 `grounding_update`、`touch`、`step` 等原有 NDJSON 事件。
- 截图保留为运行中每个 cell 后的页面帧并合成轻量 WebM 录屏；元素框选数据由 after-cell 的通用交互元素 DOM 采集生成；断言严格性（拼写、行项目 Description 为空——按列头水平重叠定位同列 Description 字段，列表状态）与断言隐式准备操作（Restore/Delete/切换 Lifecycle 等）通过通用 Agent 指导消息实现，不包含项目专用提示词或硬编码业务逻辑。
- 通用稳定性/速度机制：步骤任务强制“只完成当前步骤、完成后立即 finish”的边界；系统提示加入通用规则（原生/自定义下拉、开关状态确认、向导/Advanced Settings 先判断再填、无标签输入框回退定位、严格字段名匹配、清理删除只执行一次不进入 Deleted/Purge、页面已加载不重复 wait_for_load、完成即交付不做额外二次验证）；workspace `agent_helpers.py` 包装 `js()`，检测重复相同只读查询（含交替查询）且结果不变时在返回值追加平台提醒，确定性打破模型重复只读循环。以上均为通用 Web 自动化规则，不含特定项目业务提示。
- 慢 SPA 与循环保护：after-cell 页面就绪等待上限提高到 15 秒（页面正文稳定后提前返回），避免慢应用首屏尚未渲染时模型误判空白页；`js()` 相同只读查询在重复 ≥3 次（允许与其他只读查询交替）、间隔 ≥6 秒且页面已渲染正文时写入 loop 信号文件，引擎 watcher 取消当前 Agent run 并要求模型基于当前页面做一次交付判定（空白页允许重载一次），避免模型死循环耗尽步骤预算；若重复只读时页面正文仍为空（慢 SPA 未渲染/临时空白），helper 自动触发最多 2 次页面刷新并等待真实内容，不提前中止当前步骤；引擎在每个步骤开始写入 step marker，helper 检测 marker 变化并重置只读查询/刷新计数，避免上一自然语言步骤的观察记录误触发下一步的循环中断。
- 通用交互补充：`agent_helpers.py` 提供 `choose_option(label_text, option_text)` 通用下拉选择辅助（按字段标签定位控件、真实鼠标点击、可见 option 点击或无可见项时输入过滤并回车）；页面就绪判断要求正文与可交互元素同时就绪，避免把尚未渲染的 SPA 空壳当作已加载；`_wait_ready_sync` 在轮询期间累积短暂出现的 toast/alert，避免成功提示闪退造成断言误判；循环保护按步骤 marker 重置，finalize 提示附带当前步骤任务文本，避免取消后误用上一步历史交付；动作步骤明确只判动作是否完成（后续断言问题由断言步骤判定）。

## 16. 运行页 Map View 与运行时稳定性对齐（2026-12-24）

- Map View 复刻竞品视觉与交互：
  - 固定屏幕点阵画布（`#fafbf6`、23px 间距），节点只框选页面截图缩略图（细青绿色描边 + 轻阴影），路径标签在截图上方、统计文字在截图下方，不再有外层白卡片；
  - 节点尺寸/列间距/行距按录屏比例收紧，并对同一深度内过长的页面列自动拆分为相邻子列（每列最多 7 个节点），避免 37 个页面时总览被压成不可读的小点；
  - 元素框按角色着色：链接蓝、表单输入/下拉/开关洋红、按钮/动作触发紫、其他青；运行中活动测试以白色小胶囊贴在节点右侧堆叠显示标题与耗时；
  - 连线统一改为浅蓝平滑曲线，悬停/选中只加粗变深；空白画布点击取消选中并回到 Tests 面板；
  - 右侧 Tests/页面检查面板改为贴右的 302px 白底栏（左边框分隔，不再悬浮阴影），与竞品运行页一致；
  - 相机初始/恢复总览使用即时 `setViewport`（避免后台标签页/手动滚轮后动画被浏览器节流忽略），运行中聚焦当前活动页面后约 2.3 秒回到总览；滚轮缩放/拖拽画布会暂停自动相机并在缩放按钮右侧显示“跟随运行”，点击恢复；
  - 过滤 `chrome-error://` 等失败导航页，避免地图出现 `null` 节点。
- Runtime toast 取证：after-cell 的 `OBSERVE_JS` 现在合并页面注入的 `MutationObserver` 记录（`window.__reintest_seen_alerts`），即使成功提示在两次 after-cell 轮询之间闪现并消失，也能在后续断言中作为“运行期捕获通知”使用；断言提示词明确已捕获的成功提示不因页面刷新/筛选变化而否认。
- 通用表单下拉规则补充：页面存在多个同类 combobox 时先按字段标签匹配；输入目标文本后出现 “No records found” 说明选错字段，立即关闭并尝试下一个标签匹配控件，禁止在同一错误控件上反复点击/输入。

### 16.1 Code 页脚本格式对齐竞品（2026-12-24）

- `backend/api/src/runtime-code-export.ts` 改为输出竞品同款“本次运行浏览器动作录制”的 `asyncio + playwright.async_api` 脚本：
  - 头部说明：本次运行 ID、日期与用例状态，明确该脚本只重放动作、不做断言（“checks nothing”），下次运行步骤可能不同；
  - 启动模板：headless Chromium、`new_context(viewport=1920x1080, screen=1920x1080, device_scale_factor=1.0, is_mobile=False, has_touch=False, user_agent=... TestSprite/1.0)`、`set_default_timeout(15000)`；
  - 使用 `TESTSPRITE_URL` 环境变量 + 入口路径 `page.goto(os.environ["TESTSPRITE_URL"] + "/demo")`，刷新动作用 `# Navigate to $TESTSPRITE_URL/...` + `page.reload()`；
  - 动作注释与竞品一致：`# Click 'Clients' link`、`# Click 'text' field`、`# Click 'Filter' text field`、`# Fill '...' into text field`、`# Fill '...' into Filter text field`；
  - 定位器优先 `get_by_role(role, name=...)`、无 accessible name 时用 `page.locator("#id")` 或 `.first`；运行引擎 `_ELEM_JS` 补充采集 `id`、`nameAttr`、`ariaLabel`、`labelText`、`matchCount`，`matchCount > 1` 时导出 `.first`，与竞品重复链接/按钮的 `.first` 用法对齐；
  - 只重放 action touches（过滤断言/等待），最后 `await browser.close()` + `asyncio.run(main())`。

- Code 页加载竞态修复：用例详情 `load()` 刷新项目数据时不再清空已拉取的 `generatedCode`；切换 `caseKey/scopedRunId` 时统一重置，避免 Code 请求已 200 但页面被后续 `load()` 清回“还没有生成脚本”。

### 17. What counts as a pass 判定对齐（2026-12-24）

- 竞品文档语义（TestSprite docs `ui-rerun` / `managing-test-cases`）：
  - 步骤分 Action / Assert（YAML 中普通步骤行是 Action，`assert: ...` 是 Assertion）；
  - 整条用例通过与否只按用例顶部 “What counts as a pass”（description / pass criterion）判定；
  - “The run is judged against the What counts as a pass field at the top, not the steps.”
- Reintest 运行引擎调整（`backend/runner/engine/run_agent_case.py`）：
  - 仍逐步执行 Action / Assertion 并记录步骤证据，但 Action 步骤 `finish(success=false)` 不再单独把整条用例判失败；
  - 所有步骤结束后新增最终 pass criterion verdict：把通过标准（优先 `job.passCriterion`，回退 `job.caseGoal` / description）、各步骤结果与证据、运行期通知、最终页面信息交给判定器，按通过标准整体判定 passed/failed；
  - 判定通过时清理此前 action 步骤误判导致的失败字段，并把被顶层通过标准覆盖的 failed 步骤状态回写为 passed；判定失败时保留/生成对应失败原因与分类；
  - 判定器不可用时确定性兜底：有 Assertion 失败或提前中止则失败；否则全部 Assertion 通过即按通过标准通过，避免 Action 自述误判；
  - 数据模型/生成用例侧的显式 pass criterion 字段、生成提示词与步骤 Action/Assert 类型由 test-generation/生成会话处理；字段约定为不新增 DB 字段，`test_cases.description` 即 pass criterion（统一以“通过标准（What counts as a pass）：”开头），steps 严格区分 `action | assertion`。runner 侧已兼容 `passCriterion` 字段（缺省回退 caseGoal/description）。

### 17.1 运行速度保护（2026-12-24）

- 4 条用例并发运行曾因 Browser Use 单动作步骤无界循环/多轮重试导致单个 Action 步骤 100–450s，最终触及 30 分钟引擎上限；已将默认预算收紧：
  - `RUNTIME_MAX_ACTIONS_PER_STEP` 默认 8（上限 12）；
  - 单 Action 步骤超时 60s，单 Assertion 步骤超时 30s / max_steps 5；
  - 单用例运行预算 `RUNTIME_CASE_TIMEOUT_SEC` 默认 300s；
  - `run_agent_with_loop_guard` 重试 2 次、重试 max_steps 8、最终收尾 35s（总 45s）；
  - 页面就绪等待 12s；最终 pass criterion judge 仅在存在失败步骤/提前中止时调用，全绿用例直接通过；
  - Runner worker 引擎超时改为 6–9 分钟（按步骤数估算），不再允许单用例拖到 30 分钟。

### 17.2 模型配置拆分、通用表单辅助与运行稳定性（2026-12-24）

- 模型配置命名拆分（`.env`）：
  - 主 Agent / 判定分析沿用 DeepSeek：`LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL=DeepSeek-V4.1-Flash-1017`；
  - Browser Use Agent 使用独立且语义明确的变量：`BROWSER_USE_BASE_URL`、`BROWSER_USE_API_KEY`、`BROWSER_USE_MODEL`、`BROWSER_USE_REASONING_EFFORT=none`；runner engine 仅用 `BROWSER_USE_*` 创建 Browser Use 模型，`simple_llm_json` 判定/分析仍用 `LLM_*`；`MIDSCENE_MODEL_*` 命名已移除，Runner 子进程脱敏同步覆盖 `BROWSER_USE_API_KEY`。
- `What counts as a pass` 判定补充：步骤断言中的货币符号/代码/数字格式沿用其他习惯（如步骤写 `$`/USD，而目标应用统一显示 EUR/€）时，只要金额数值、计算、状态、持久化与清理满足通过标准，不因符号格式差异判失败；只有数值/计算/状态/结果不符才失败。
- 通用 Browser Use 加速与可靠性：
  - 每个用例进入第一步前先按入口地址预打开并等待页面正文/可交互元素就绪（最长 15s，空白时重试一次 reload；未就绪回退为 Agent 自行打开入口地址），避免模型第一步浪费多次导航；
  - 保留单 Agent/REPL 跨步骤复用，不每步重建上下文；
  - Agent workspace helper 新增通用高阶辅助 `click_text(text, role='')`、`fill_field(label, value, index=0)`、`fill_fields([...])`（按 label/placeholder/aria-label/name/相邻标签/表格列头定位真实输入框并点击输入，自动确认精确匹配的自动完成建议，找不到文本输入框时回退 `choose_option`）；`choose_option` 支持无 id 的原生 `<select>`（使用原生 value setter + input/change 事件兼容 React 受控组件）；
  - 空白页/加载失败恢复：helper 检测到 `document.body` 正文为空时自动刷新，连续空白时重新打开入口地址（最多 5 次），避免停在空白页耗尽步骤预算。
- 并发与预算：默认 Runner 并发 `EXECUTION_CONCURRENCY=6`（与竞品录屏中的 6 browsers 一致，避免过多并发导致外部应用空白页/模型排队），`RUNTIME_CASE_TIMEOUT_SEC` 默认 480s，Runner 引擎硬超时为用例预算 +150s 余量；步骤超时按剩余预算动态收缩，避免 worker 在用例收尾/判定前强杀显示“运行器异常退出”。
- 运行尾部与交互稳定性补充（2026-12-24）：
  - 录屏编码优化：`build_slideshow_video` 对截图序列最多等间隔采样 48 帧、保持约 24s 时长，ffmpeg 改用 960×540 + libvpx realtime/cpu-used=8，编码从最长 120s 降至约 2–3s；
  - 动作/断言任务附带“用例步骤概览（仅上下文）”，明确只执行当前步骤，避免模型丢掉上下文；动作步骤失败且预算充足时自动重试一次（只补齐未完成操作）；
  - `click_at_xy` 在点击非输入控件后显式 blur 旧焦点，防止随后 `type_text` 误写入之前聚焦的输入框；页面快照发现正文为空/停在 Processing 时自动 reload 一次；
  - `max_context_chars=60000` 控制超长会话上下文，`RUNTIME_CASE_TIMEOUT_SEC` 默认 600s，保留足够预算完成清理与最终判定。


### 17.3 运行时交互可靠性收口（2026-12-24）

- 真实键盘输入：`type_text` 改为通过 CDP 真实逐字符 key/char/keyUp 事件输入，并补发 input/change；解决 `Input.insertText` 绕过 React/Vue 受控输入导致“界面已有文字但框架状态为空、Save 按钮 disabled、远程搜索下拉不加载”的根因问题。
- 下拉/combobox 自动选择：在 combobox/搜索输入框键入文字后自动轮询并点击精确或前缀匹配的可见 option；`choose_option` 幂等（输入框值/控件文本已显示目标值则直接成功，避免重试重复点击导致选中状态丢失）、失败时重新展开清空再试一次并轮询异步选项，最终未选中才抛错让 Agent 重试。
- 通用表单辅助修正：`fill_field(s)` 以字段中心在表头列范围内匹配列字段（避免误匹配相邻 Description/富文本编辑器），支持 `index=N` 填写多行同名行项目；目标行未出现时自动点击 Add/Add Item/添加 展开；原生 `<select>` 不走坐标点击，交由 `choose_option`；点击 disabled 按钮抛出可操作错误提示；点击非输入控件时仅对按钮/链接清焦点，避免关闭自定义下拉。
- 通用焦点保护：`type_text` 在旧输入框仍聚焦且已有内容时阻止误写；预导航时遇到登录页自动重开入口地址最多 4 次并禁止猜测/输入任何账号密码。
- 多动作步骤与预算：动作步骤 max_steps 默认 28、单步超时上限 150s，动作失败且预算充足时自动重试一次；任务提示要求逐项核对金额/下拉/开关，并用 `click_text('Save')` 保存；Save 无变化先补齐缺失字段而非重复点击；`line_item_description_guard` 对要求具体行项目名称的断言生效：必须确认名称出现在行项目 Description/描述字段中，仅 Item/产品字段显示名称而 Description 为空判失败（与 ASSERT_EXTEND 判定口径一致）。
- 本地 `.env` 并发/节奏：`EXECUTION_CONCURRENCY=4`、`RUNNER_START_STAGGER_MS=4000`，避免演示环境同时创建过多会话导致登录页/空白页。

### 17.4 动作证据核对与重试修正（2026-12-24）

- 动作证据核对 `action_evidence_missing` 在识别页面文本与表单值时排除隐藏/不可见输入框（如 CSRF/隐藏 ID），避免隐藏 token 中的数字误命中页面所需金额，导致漏填金额的动作被误判为已完成；同时核对 `switch <label> on|off` 的开关状态。
- 动作未完成时使用 `agent.add_new_task(retry_task)` 清空旧上下文后重试一次，重试提示携带缺失值/开关/保存要求；重试后再次核对证据，仍缺失则判定该动作未完成。
- 预算以代码当前默认值为准：动作步骤 `max_steps=28`、断言 `max_steps=6`、单用例 `RUNTIME_CASE_TIMEOUT_SEC=720`（Runner 引擎超时为用例预算 +150s；17.1 中的早期收紧数值已被本节与 17.3 覆盖）。
- 表格列/数值字段通用定位：`fill_field` 对表头列使用 `th/[role=columnheader]` 单元格矩形做几何匹配并允许列内偏移；数值填写支持包含/被包含的宽松标签（如 Discount Value / Discount / Amount）匹配，解决使用表格 `Received` 列或折扣数值字段时找不到输入框的问题。
- 下拉选项可点击性校验：`choose_option`、`type_text` 自动选择、`press_key(Enter)` 与 `fill_field` 建议确认均通过 `document.elementFromPoint` 校验候选 option 中心确实可点击，忽略滚动列表中被裁剪/不可见的 option；找不到可点击项时退回输入过滤词重新展开选择，避免点到页面底部编辑器等背景元素。
- 通用保存守卫：当前动作步骤在 `Click Save` 之前明确要求写入的引号文本/数字（或开关状态）尚未出现在页面可见文本与可见表单值时，`click_at_xy` 阻止点击 Save 并返回缺失项提示；避免在付款等不可回退表单上过早保存出错误金额。

### 17.5 最终判定与状态操作收口（2026-12-25）

- 状态操作（Approve / Convert To / Mark Paid / Mark Sent / Archive / Restore / Delete）菜单项点击后可能出现确认弹窗（如 `Approve — Are you sure? [Yes]`），动作提示要求必须点击 `Yes / Confirm / 确认` 完成确认，并在操作后刷新/重读状态或成功提示；断言提示要求状态切换后页面未即时刷新时先 reload/重新打开记录再判定，避免把旧 DOM 状态误判为失败。
- 多行表单：已有一行时只点击一次 `Add Item`，把新值填入新出现的最后一行（`fill_field(..., index=最后一行)`），禁止覆盖已有行或重复点击 `Add Item`。
- 列表 Lifecycle 筛选：动作步骤要求切换筛选时先进入对应主列表页，再勾选目标状态、点击 Apply 并确认筛选文本/列表刷新；断言要求记录出现在 Archived 列表时，若上一步是切换 Lifecycle 筛选，则按 Reset → 仅勾选 Archived → Apply → Filter 的顺序核验目标行。
- 最终 pass criterion 判定不再覆盖明确失败的 Assertion（仅允许规则 3.1 的纯货币符号/格式差异）；`line_item_description_guard` 对任意具体行项目名称断言生效，Description 为空而仅 Item 显示名称时判失败，并保留该失败原因作为最终失败证据。
- 行项目填写可靠性（2026-12-25）：`fill_field` 对表头列只接受同列候选（避免 `index=1` 时误选下一列 Description 文本域），并在输入后轮询异步建议选项（最长约 4s）；`type_text` 拒绝向非输入焦点（如 `tr`/`div`）输入，且当焦点位于 Tax Rate/税率列但当前步骤未要求税率时拦截，提示改用 Item 列；行项目填写提示要求优先调用 `fill_field/fill_fields` 并明确 Item 第一列、Description 第二列与产品建议选择。
- 断言步骤超时提高至 75s / max_steps=8，覆盖 Tax Settings 清理核验等较长断言；Active 列表断言在切换 Lifecycle/Apply 后要求等待刷新并在 Filter/Search 输入目标名称过滤后再核对（避免分页导致误判）。
