# CDP vs Playwright / split vs unified browser tools

All numbers below were produced on the local BookStack instance
(`http://localhost:8080`) against a real Chromium. Raw results are in this
directory.

## Candidates

| ID | Browser interface | Engine | Unique tools |
|---|---|---|---|
| A1 | split: `browser_open`, `browser_click`, `browser_read`, `read_web_page` | CDP for live calls, HTTP fetch for `read_web_page` | 4 |
| A2 | unified `browser` with `open/snapshot/click(ref)/type(ref)/screenshot` | CDP | 1 |
| A3 | same unified interface as A2 | Playwright | 1 (engine control only) |

## 1. Engine benchmark (`engine-results.json`)

Same deterministic flow: open `/login` → snapshot → click “忘记密码?” by ref →
`/password/email` → `/`. 8 iterations, median values in ms.

| Phase | CDP | Playwright |
|---|---:|---:|
| session/target creation | 105.8 | 52.3 |
| navigate `/login` | 205.2 | 144.8 |
| ref snapshot | 3.6 | 4.2 |
| click by ref + wait for URL | 145.0 | 225.8 |
| screenshot (incl. write) | 69.6 | 21.4 |
| navigate `/password/email` | 124.9 | 110.5 |
| navigate `/` | 242.4 | 237.3 |
| click success rate | 100% | 100% |

CDP wins on snapshots and ref clicks; Playwright wins on navigation and
screenshots. No engine is uniformly faster. (The screenshot row in this table
includes a fresh page/context; the isolated screenshot benchmark below is
warmer, hence the lower absolute numbers.)

## 2. Screenshot variants (`screenshot-results.json`)

12 iterations, mean.

| Variant | ms | bytes |
|---|---:|---:|
| Playwright JPEG q72 | 16.5 | 21.7 KB |
| CDP `captureScreenshot` + write | 37.1 | 22.4 KB |
| CDP + `optimizeForSpeed` | 39.8 | 22.4 KB |
| CDP `fromSurface:false` | 257.5 | 9.8 KB |
| CDP capture only (no write) | 29.4 | — |

CDP screenshots are ~2x slower but remain tens of milliseconds; decoding and
file writing account for ~8 ms.

## 3. Tool interface A/B with the real model (`tool-ab-results.json`)

Task: open `/login`, follow “忘记密码?”, report the reset page, open
`/register`, report the result. 3 trials per variant, same model and prompt.

| Variant | Calls | Errors | Wall time | Accurate |
|---|---:|---:|---:|---:|
| A1 split tools | 4.0 | 0 | 13.5 s | 3/3 |
| A2 unified `browser` | 3.0 | 0 | 5.6 s | 3/3 |

The unified tool used 25% fewer calls and was ~2.4x faster in wall time, with
the same accuracy.

Real session history supports the same direction: one session needed 40
`browser_*` calls, another used 32 `read_web_page` calls, and one session had
13 browser-tool errors out of 24 calls. The split interface forces the model to
choose between two page-reading mechanisms and to guess selectors.

## 4. Recording / replay (`video-results.json`)

Same flow, 3 iterations.

| Variant | Flow overhead | Frames | Video size | Duration | Encode |
|---|---:|---:|---:|---:|---:|
| Playwright context video | ~0 ms | 25 fps | 96.1 KB | 3.6 s | 0 ms |
| CDP screencast + ffmpeg | ~0 ms | 10.3 | 15.1 KB | 1.0 s | 245 ms |

CDP screencast is change-driven: fewer frames, a shorter encoded duration than
the real flow, and visibly choppier playback. Playwright video is smoother and
time-accurate. Step screenshots work during both recordings (3/3).

## Decision

- **Agent exploration:** use the unified CDP `browser` tool for every agent.
  It removes the second page-reading mechanism, gives stable element refs, cuts
  tool calls, and faster wall time. The existing `browser_step` /
  `browser_page` events and screenshots are preserved, so the Exploration
  panel is unchanged.
- **Test runner:** keep Playwright. Generated tests are Playwright Python, and
  Playwright video is smoother/time-accurate than CDP screencast. The runner's
  step replay, HTML snapshots and video stay as they are.
- **Removed production code:** `read_web_page`, `browser_open`,
  `browser_click`, `browser_read`, `src/web-tools.ts`, `src/web.ts`. The old
  split tools live only under `experiments/.../baseline/` for reproducibility.

## Subjective items left to the human

1. **Tool name**: `browser` vs `cdp` (display only; behaviour is identical).
2. **CDP screenshot cost**: ~2x Playwright per screenshot (37 ms vs 16 ms). We
   accepted it for the unified interface; a page with hundreds of steps may
   prefer Playwright screenshots.
3. **Video smoothness vs size**: CDP screencast is much smaller but choppy;
   Playwright is smoother and larger.
