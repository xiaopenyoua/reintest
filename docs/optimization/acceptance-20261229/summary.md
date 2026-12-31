# 测试用例生成验收记录（2026-12-29，单 Agent + 仓库/PRD 影响）

> 历史记录：本轮为“首次少量 + 同项目续跑”，耗时 90–160 min 属不可接受基线；新验收口径见 `docs/optimization/test-generation-acceptance-plan-20261230.md`（17 分钟时间基线、冷启动多轮稳定性、五维指标）。

目标：通用 Web 应用端到端测试生成平台（禁止站点专项规则）。竞品基线 11 条，目标 ≥5×（≥55 条），质量按 Quality Bar v4，零红线。所有运行均为全新项目 + 全新会话，生成期间未修改 Agent/Skill/工具/提示词。

## 结果总览

| 数据集 | 项目 / 会话 | 应用版本 | 用例数 | 倍数 | 行为（verified/blocked/partial） | 覆盖缺口 | cleanup | 契约/一致性 | 结论 |
|---|---|---|---:|---:|---|---:|---|---|---|---|
| BookStack R8（单 Agent，续跑） | `c76e1a3b-09e5-4d58-b1d7-27a3d04eb8dd` / `be24c933-728d-4135-b536-2613ec148487` | v10 applied | 63 | 5.73× | 86 / 1 / 1 | 0 uncovered, 0 invalid | verified（32 markers / 48 checks） | 63=63=63；96/A+、零红线 | 通过 |
| Invoicing R8（单 Agent，续跑） | `701de8f6-8a14-4542-a9bf-624bd20183be` / `33d44ef0-f98e-4e9f-b75c-e862ddfccbb7` | v13 applied | 57 | 5.18× | 88 / 1 / 0 | 0 uncovered, 0 invalid | blocked（应用无 Purge 入口，如实记录） | UI 57 = DB 57 = 文件 57；57/57 pass 前缀与 action+assertion，54/57 TIMESTAMP（其余只读）；零红线 | 通过 |
| ReinPlan 估算/收集/工作流（仓库+PRD，不测发布） | `50f1e928-18a5-4690-a7fa-accb0e43d02b` / `9f6caa8c-b639-4f31-8ac1-13fb12871498` | v13 applied | 55 | 5.00× | 66 / 2 / 1 | 0 uncovered, 0 invalid | verified | UI 55 = DB 55 = 文件 55；55/55 pass 前缀与 action+assertion、55/55 TIMESTAMP、无硬编码 origin；High 34 / Medium 21；零红线 | 通过 |

## 说明

- **BookStack R8**：首次 24 条后同项目续跑至 63 条（39 增量 + 24 保留），聊天确认卡、`/plan`、DB、`.reintest/test-cases` 一致；14 模块全覆盖。
- **Invoicing R8**：首轮 11 条后同项目续跑至 57 条；`create_test_cases` 在最终轮提交 6 条新场景，清理因应用 Products 无 Purge UI 入口保持 blocked（2 条软删产品残留已在会话报告说明）。
- **ReinPlan**：上传 `prd-estimate-module.md`、`prd-workflow-module.md` 并关联 Gitea 仓库 `dtp-test/team-collaboration-copy`；按用户指示改测“收集”模块、不测发布（发布因组件数据源无数据无法测试）。首轮 31 条（v8 applied），续跑补充探测至 69 行为 / 55 条（v13 applied）。历史记录：未关联仓库/文档时 ReinPlan QTY-01 为 19 条（发布/工作流受阻）；仓库+PRD 首测（估算/发布/工作流，含发布）为 16 条、85/B，解锁了工作流流程配置与状态流转但发布仍 blocked。本次改测收集后达到 55 条。

## 遗留与透明说明

- Invoicing 应用无 Purge 入口导致 cleanup 如实 blocked（非伪造清理）。
- ReinPlan 仍有 2 条 blocked（全局未保存守卫实现不存在、估算整体系删除 UI 不存在）与 1 条 partial（估算类型切换映射），未作为 behaviorRefs；发布模块按要求未测。
- 历史验收口径已更新为 `docs/optimization/test-generation-acceptance-plan-20261230.md`（17 分钟时间基线、三数据集、五维 + 稳定性）。
