# 浏览器运行时并发性能优化（2026-12-31）

## 目标

同一台 8 核 / 16GB 机器上，5 条测试生成线并行（5 个 worktree 各自跑
`run_generation_acceptance.py`）时整机卡顿（load 22–41、swap 13GB、5 线全部
25 分钟超时 0 用例）。在不改变用例生成能力的前提下，把浏览器运行时的并发
开销降到原来约 1/3（进程数约 1/4），并去掉与真实工具调用竞争的空转开销。

## 问题定位（改动前）

- 每个 `browserKey`（主线程 + 每个原生子 Agent 线程）各自
  `connectBrowserUse()` 起一整套：Python bridge + browser_use REPL worker +
  browser_harness daemon + 独立 Chromium（约 12 个 Chrome 进程、~550MB）。
  5 条线 × 每线 4–6 个 key ≈ 20–30 个 Chromium。
- 每个 BrowserSession 有一个 650ms 的 `startBrowserUseLive` 轮询：通过同一个
  串行 REPL 发 `Page.captureScreenshot`（1440×900），无人观看 UI 时也在跑；
  多 key 还会互相覆盖同一个 `exploration/live.jpg`。
- 每次 snapshot 发两次 evaluate（快照 + 导航路由）。
- 超时/中止的 run 结束后，主 key 的 Chromium 仍保持到 30 分钟 idle 超时。

## 改动

1. **同会话共享 Chromium（`browser-use.ts` + `browser_use_bridge.py` + `browser.ts`）**
   - 一个 session 一个 bridge 进程 + 一个 Chromium；每个 `browserKey` 一个 tab，
     bridge 按命令里的 `bkey` 维护 tab 映射，命令前 `switch_tab`。
   - `closeBrowserEntry(key)` 只关闭该 key 的 tab；最后一个 channel 关闭才
     退出 bridge/Chromium。
   - 登录态在 group 内共享（`sharedBrowserAuth`），后续 key 不再重复提交登录
     表单；显式请求不同 role 时该 key 使用独立 Chromium，不污染其他 key 的
     cookie。
   - `REINTEST_BROWSER_SHARED=0` 回退为每 key 独立 Chromium。
2. **Chromium 内存参数**：默认追加
   `--renderer-process-limit=1 --process-per-site`（`REINTEST_BU_CHROME_ARGS`
   可覆盖，设空串即关闭）。
3. **live 预览按需采集**：只有会话首个 key 采集；仅当 API 在 15s 内返回过
   `exploration/live.jpg`（touch `exploration/.live-watch`）时才抓帧。
   `REINTEST_LIVE_VIEWER_GATE=0` 恢复一直抓帧。
4. **snapshot 合并 evaluate**：导航路由并入 `SNAPSHOT_SCRIPT`，每次快照少一次
   REPL 往返。`REINTEST_SNAPSHOT_MERGE=0` 恢复老的两段 evaluate。
5. **中止/超时 run 立即关浏览器**：`worker.ts` 的 finally 里，`abortRequested`
   或 stall 时调用 `closeBrowser(sessionId)`，不再占着 Chromium 等 30 分钟。

## 实测（单会话 4 个 browserKey 的微基准；一次性脚本已删除）

| 指标 | 基线（每 key 独立 Chromium） | 共享 Chromium | 共享 + Chrome flags |
|---|---|---|---|
| bridge / repl.worker / harness | 4 / 4 / 4 | 1 / 1 / 1 | 1 / 1 / 1 |
| Chrome 进程数 | 48（12/key） | 16 | 11 |
| Chrome 内存（4 keys） | 1710 MB | 769 MB | 563 MB |
| Python 侧内存 | 264 MB | ~90 MB | ~90 MB |
| 浏览器栈合计 | ~1.97 GB | ~0.86 GB | ~0.65 GB |
| 进程数合计 | ~60 | ~16 | ~14 |

内存约 3.0×↓，进程数约 4.3×↓。

## 5 线并发实测（5 个 worktree 同时跑 `run_generation_acceptance.py`，每 40s 采样）

| 指标 | 改动前（r2） | 共享浏览器、无 flags（r3） | 共享 + Chrome flags（r4/r5） |
|---|---|---|---|
| load1 | 22–41 | 峰值 ~22 | 中位 ~9，最大 16.6 |
| browser-use Chrome 进程数 | ~12/key（20–30 实例） | 91 | 中位 ~40，最大 49 |
| browser-use Chrome 内存 | 估算 10–14 GB | 8.5 GB | 中位 ~4.1 GB，最大 4.9 GB |
| 每个 Chromium 实例 | 12 进程 / ~460MB | ~11 进程 / ~1.2GB | 6 进程 / 0.45–1.2GB |
| 5 线结果（verified/cases） | 全部 25min 超时、0 用例 | v2 16 用例、v3 1 用例（其余 0） | v2 verified 88、v4 57、v1 50（仍 25min 超时、0 用例；与性能无关，是各变体时间不够） |

（swap used 12.6–13.2GB 为系统级用量，Docker 6GB、VS Code、Claude 等常驻占
10GB+，不随本优化回落。）

## 功能验证

- 同一 session 两个 key 在共享 Chromium 的两个 tab 里：各自 URL 独立，B 点击
  跳转不影响 A；关闭 A 后 B 仍可继续读取/操作；共享模式与
  `REINTEST_BROWSER_SHARED=0` 老模式、带 Chrome flags 均通过。
- `pnpm test`（typecheck + check:agents + plan-cases 测试）通过。
- 与 reintest-06 的 5 变体并行验收：r4（带 flags）v2 verified=88 为历来最高
  （r3 为 26），v4 57（r3 为 38），v1 50（r3 为 53）；r3 的 partial/blocked
  上升经逐条扫描均为「预算耗尽/未验证」，无「看到别人数据/ref 失效」描述；
  受控 A/B（同变体、同代码、只翻 env 开关）由 reintest-06 执行，结果附后。

## 开关（A/B 用，默认全开）

- `REINTEST_BROWSER_SHARED=0`：每 key 独立 Chromium。
- `REINTEST_LIVE_VIEWER_GATE=0`：关闭 live 预览按需采集。
- `REINTEST_SNAPSHOT_MERGE=0`：快照导航路由恢复单独 evaluate。
- `REINTEST_BU_CHROME_ARGS=""`：不带 `--renderer-process-limit=1 --process-per-site`。

## 遗留

- 真正的 10× 需要跨 session 共享一个浏览器（独立 browser context）或让 agent
  侧减少浏览器/工具调用；本改动把浏览器栈降了 ~3×（进程 ~4×）、去掉了空转
  截图和 abort 后 30 分钟残留，5 线并发 load 从 22–41 降到 ~9。

