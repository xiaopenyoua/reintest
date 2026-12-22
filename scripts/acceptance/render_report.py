#!/usr/bin/env python3
"""Render the acceptance report (baseline vs new run) from DB metrics."""

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_acceptance as ra  # noqa: E402

BASELINE_NAMES = {
    "bookstack": "BookStack 核心流程测试",
    "invoicing-react-demo": "Invoice Ninja React Demo",
    "reinplan": "ReinPlan 测试平台",
    "saucedemo": "SauceDemo 核心流程测试",
    "practice-software-testing": "Practice Software Testing 核心流程",
    "orangehrm": "OrangeHRM 开源版核心流程",
    "openemr": "OpenEMR Demo 核心流程",
    "moodle-sandbox": "Moodle Sandbox 核心流程测试",
    "the-internet": "the-internet 核心流程",
    "altoro-mutual": "Altoro Mutual 演示银行",
    "grafana-play": "Grafana Play 核心流程测试",
    "blazedemo": "BlazeDemo 机票预订",
    "try-discourse": "Discourse Demo 核心流程测试",
    "openlibrary": "Open Library 核心流程测试",
    "automation-exercise": "AutomationExercise 核心流程",
    "demoblaze": "DemoBlaze 核心流程测试",
    "prestashop-demo": "PrestaShop Demo 商店",
    "saleor-demo": "Saleor Demo Store",
    "ghost-demo": "Ghost Demo 站点",
    "dolibarr-demo": "Dolibarr 演示站",
    "swagger-petstore": "Petstore Swagger UI",
    "globalsqa-banking": "XYZ Bank 演示站",
}


def baseline_metrics(workspace_name: str) -> dict[str, dict]:
    ws = ra.sql_one(
        f"select id from workspaces where name={ra.esc(workspace_name)} order by created_at desc limit 1"
    )
    if not ws:
        return {}
    rows = ra.sql(
        f"""
        select p.name,
          (select count(*) from test_cases tc
             join plan_versions pv on pv.id=tc.plan_version_id
             join plans pl on pl.id=pv.plan_id and pv.version=pl.active_version
             where pl.project_id=p.id) cases,
          (select count(*) from execution_case_results r
             join executions e on e.id=r.execution_id
             where e.project_id=p.id and r.status='passed') passed,
          (select count(*) from execution_case_results r
             join executions e on e.id=r.execution_id
             where e.project_id=p.id and r.status='failed') failed,
          (select count(*) from eval_codegen_runs c join executions e on e.id=c.execution_id
             where e.project_id=p.id and c.first_verify_ok) fv,
          (select count(*) from eval_codegen_runs c join executions e on e.id=c.execution_id
             where e.project_id=p.id and c.final_ok) fo,
          (select count(*) from eval_codegen_runs c join executions e on e.id=c.execution_id
             where e.project_id=p.id) cg,
          (select count(*) from session_events se join agent_sessions s on s.id=se.session_id
             where s.project_id=p.id and se.type='evidence_brief') briefs,
          (select count(*) from execution_case_results r join executions e on e.id=r.execution_id
             where e.project_id=p.id and r.failure_class='agent_error') agent_err
        from projects p where p.workspace_id={ra.esc(ws)}
        """
    )
    out = {}
    for r in rows:
        out[r[0]] = {
            "cases": int(r[1]),
            "passed": int(r[2]),
            "failed": int(r[3]),
            "firstVerifyOk": int(r[4]),
            "finalOk": int(r[5]),
            "codegen": int(r[6]),
            "briefs": int(r[7]),
            "agentError": int(r[8]),
        }
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", default="docs/optimization/acceptance-20261221")
    parser.add_argument("--workspace", required=True)
    parser.add_argument("--baseline-workspace", default="验收-20x-全量22-20261219")
    parser.add_argument("--heal-json", default=None)
    args = parser.parse_args()
    out_dir = Path(args.out_dir)
    summary = json.loads((out_dir / "summary.json").read_text(encoding="utf-8"))
    results = summary["results"]
    base = baseline_metrics(args.baseline_workspace)
    heal_by_project = {}
    if args.heal_json and Path(args.heal_json).exists():
        for item in json.loads(Path(args.heal_json).read_text(encoding="utf-8")):
            heal_by_project[item.get("project")] = item

    lines = [
        "# 优化验收报告（2026-12-21，全量 22 项目）",
        "",
        f"- 验收工作区：`{args.workspace}`",
        f"- 生成时间：{datetime.now().isoformat(timespec='seconds')}",
        "- 数据集：`docs/test-datasets/web-projects.json` 全部 22 个项目",
        "- 基线：2026-12-19 全量验收工作区 `验收-20x-全量22-20261219`",
        "- 驱动：`scripts/acceptance/run_acceptance.py`（REST API 与 Web UI 等价：建项目/环境/账号 → 会话探索规划 → 自动处理审批卡片 → 应用并运行）；后续修复阶段由 `scripts/acceptance/heal_workspace.py` 对全部项目触发“让 Agent 看看”。",
        "",
        "## 1. 分项目对比",
        "",
        "| dataset | 基线用例 | 新用例 | 基线通过 | 新通过 | 基线失败 | 新失败 | 基线首验 | 新首验 | 基线脚本就绪 | 新脚本就绪 | 新有效校验 | 新 Brief | 规划s | 执行s |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    tot = {"b_cases": 0, "n_cases": 0, "b_pass": 0, "n_pass": 0, "b_fail": 0, "n_fail": 0,
           "b_fv": 0, "n_fv": 0, "b_fo": 0, "n_fo": 0, "b_cg": 0, "n_cg": 0, "briefs": 0}
    for r in results:
        pid = r["id"]
        b = base.get(BASELINE_NAMES.get(pid, ""), {})
        m = r.get("metrics", {})
        cr = m.get("caseResults") or []
        passed = sum(x["count"] for x in cr if x["status"] == "passed")
        failed = sum(x["count"] for x in cr if x["status"] == "failed")
        cg = m.get("codegen") or {}
        cases = m.get("activeCases", r.get("plan", {}).get("cases", 0)) or 0
        fv = cg.get("firstVerifyOk", 0)
        fo = cg.get("finalOk", 0)
        gen = cg.get("generatedWithVerify", 0)
        briefs = m.get("briefs", 0)
        validated = m.get("scriptsValidated", 0)
        tot["b_cases"] += b.get("cases", 0); tot["n_cases"] += cases
        tot["b_pass"] += b.get("passed", 0); tot["n_pass"] += passed
        tot["b_fail"] += b.get("failed", 0); tot["n_fail"] += failed
        tot["b_fv"] += b.get("firstVerifyOk", 0); tot["n_fv"] += fv
        tot["b_fo"] += b.get("finalOk", 0); tot["n_fo"] += fo
        tot["b_cg"] += b.get("codegen", 0); tot["n_cg"] += gen
        tot["briefs"] += briefs
        lines.append(
            f"| {pid} | {b.get('cases','-')} | {cases} | {b.get('passed','-')} | {passed} | "
            f"{b.get('failed','-')} | {failed} | {b.get('firstVerifyOk','-')}/{b.get('codegen','-')} | "
            f"{fv}/{gen} | {b.get('finalOk','-')}/{b.get('codegen','-')} | {fo}/{gen} | {validated} | "
            f"{briefs} | {r.get('planningSeconds','-')} | {r.get('executionSeconds','-')} |"
        )
    def pct(a, b):
        return f"{(a / b * 100):.1f}%" if b else "-"
    lines += [
        "",
        "### 汇总（22 项目）",
        "",
        "| 指标 | 基线（2026-12-19） | 本次验收 |",
        "|---|---:|---:|",
        f"| 用例总数 | {tot['b_cases']} | {tot['n_cases']} |",
        f"| 通过 / 失败 | {tot['b_pass']} / {tot['b_fail']} | {tot['n_pass']} / {tot['n_fail']} |",
        f"| 通过率 | {pct(tot['b_pass'], tot['b_cases'])} | {pct(tot['n_pass'], tot['n_cases'])} |",
        f"| 脚本首验通过 | {tot['b_fv']}/{tot['b_cg']} ({pct(tot['b_fv'], tot['b_cg'])}) | {tot['n_fv']}/{tot['n_cg']} ({pct(tot['n_fv'], tot['n_cg'])}) |",
        f"| 脚本最终就绪 | {tot['b_fo']}/{tot['b_cg']} ({pct(tot['b_fo'], tot['b_cg'])}) | {tot['n_fo']}/{tot['n_cg']} ({pct(tot['n_fo'], tot['n_cg'])}) |",
        f"| Evidence Brief 数 | - | {tot['briefs']} |",
        f"| 完成项目数 | - | {sum(1 for r in results if r.get('ok'))}/{len(results)} |",
    ]
    if heal_by_project:
        runs = sum(len(v.get("healRuns", [])) for v in heal_by_project.values())
        healed = sum(v.get("healedCount", 0) for v in heal_by_project.values())
        lines += [
            "",
            "## 2. “让 Agent 看看”修复阶段",
            "",
            f"- 触发修复的失败用例数（heal runs）：{runs}",
            f"- 修复后验证通过：{healed}（{pct(healed, runs)}）",
            "",
            "| 项目 | heal runs | 修复成功 | 说明 |",
            "|---|---:|---:|---|",
        ]
        for project, item in sorted(heal_by_project.items()):
            runs_i = len(item.get("healRuns", []))
            healed_i = item.get("healedCount", 0)
            statuses = {}
            for hr in item.get("healRuns", []):
                statuses[hr.get("status")] = statuses.get(hr.get("status"), 0) + 1
            note = ", ".join(f"{k}:{v}" for k, v in sorted(statuses.items()))
            lines.append(f"| {project} | {runs_i} | {healed_i} | {note}{' ' + item.get('error','') if item.get('error') else ''} |")
    lines += [
        "",
        "## 3. 问题归因与结论",
        "",
        "（见 `docs/optimization/competitor-testsprite-and-schemes.md` 与本节补充）",
    ]
    (out_dir / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {out_dir / 'report.md'}")


if __name__ == "__main__":
    main()
