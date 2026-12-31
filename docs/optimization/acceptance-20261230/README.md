# 生成 / 修复架构升级验收（2026-12-30）

验收方案：`docs/optimization/test-generation-acceptance-plan-20261230.md`
时间基线：17 分钟（竞品录屏逆向，非历史 90–160m）
数据集：BookStack / Invoicing / ReinPlan；五维：提速、提质、提量、提深度、提广度 + 稳定性

## 首轮运行（Invoicing，新架构）

- 命令：`python3 scripts/acceptance/run_generation_acceptance.py --projects invoicing-react-demo --timeout-min 20 --out /tmp/gen-acc-invoicing-2.json`
- 结果：**未达标**（20 分钟超时无提案）。20 分钟超时快照：16 个实体（6 core）、22 条 verified 行为（Clients 7 / Products 4 / Invoices 5 / Payments 3 / 全局 picker、删除回退、跨实体各 1）、cleanup verified；0 条用例。结果 JSON：`invoicing-r1-timeout.json`。
- 观察：
  - Agent 未主动派生原生子 Agent（全部浏览器/探测由主线程串行完成，191 次 browser 工具调用）——随后已补 `subagent_parallel_hint` 确定性 steer（见下）；
  - 采样到 2 次 Codex auto-compact（~99k input tokens 触发；第一次约 5 分钟无事件，第二次约 2 分钟无事件），显著拖慢墙钟；
  - 质量信号正常：行为证据含精确金额/状态/toast，清理闸门按 marker×view verified，尚未进入 Understanding Gate/起草。

## 结论

架构改造（单主 Agent + 原生只读子 Agent + 知识黑板/Understanding Gate + heal 并入 + 遗留清理 + Codex App Server 使用修正）已完成并通过 `pnpm test`/smoke；但 **17 分钟基线尚未达成**。下一步见架构文档“待办（下一轮）”：确定性并行勘察 steer、auto-compact 阈值调优/上下文裁剪、按切片并行起草实测、以及三数据集 N≥3 冷启动稳定性验收。

## 补充验证（6 分钟快速轮，验证确定性并行 steer）

- 在 `record_inventory` 后（15 实体）worker 写入 `subagent_parallel_hint` 并 steer；主 Agent 随即调用原生 `native_spawnAgent` 3 次（3 个只读子 Agent 并行勘察），证明按需原生子 Agent 链路与只读隔离配置可用。
- 该轮 6 分钟超时自动 abort（验收脚本 `--timeout-min 6`），不作为 17min 验收结果。
