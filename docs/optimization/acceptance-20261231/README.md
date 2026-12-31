# 验收记录：认领制切分（2026-12-31）

目的：验证「认领制切分」是否改善探索拆分质量。方案与取舍见
`docs/optimization/subagent-slicing-claim-protocol-20261231.md`。

## 环境

| 项 | 值 |
|---|---|
| 数据集 | Invoicing（`react.invoicing.co/demo`，免登录、单默认角色） |
| 命令 | `python3 scripts/acceptance/run_generation_acceptance.py --projects invoicing-react-demo --timeout-min 25 --out docs/optimization/acceptance-20261231/invoicing-claim-r1.json` |
| Agent 版本 | `DEFAULT_AGENTS_VERSION=74`（认领制 soul 条目） |
| 工具数 | 40（新增 `record_slice_plan`） |
| 会话 | `d64840de-dc9c-463d-817e-2a29c5859f3e` |
| 冷启动 | 全新 workspace/project/environment/session；concurrency=1；未改模型/技能/工具白名单之外的任何参数 |

## 对照基线（2026-12-30，`acceptance-20261230/`）

同数据集、同通用提示词、同一架构（认领制之前）：

| 轮次 | 时长 | 实体 | verified 行为 | 用例 | 结果 |
|---|---|---|---|---|---|
| r1 | 20min 超时 | 16（6 core） | 22 | 0 | 缺口 40→27，约 1.5 分钟/缺口 |
| r3 | 20.3min `completed` | 16（6 core） | 22 | 0 | 清理 verified、零红线，仍未到起草 |

## 本轮观察项

1. `subagent_claim_request` 事件是否发出
2. 认领轮子 Agent 派生数（期望 2–4）
3. `record_slice_plan` 是否被调用；校验通过还是被拒（未认领/重复认领/清单外实体）
4. 缺口消化速率 vs 基线的 1.5 分钟/缺口
5. 是否产出用例提案

## 结果

（实测完成后填写）