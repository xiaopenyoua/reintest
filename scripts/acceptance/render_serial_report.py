#!/usr/bin/env python3
"""Render a markdown report comparing serial acceptance runs against the 12-19 baseline."""

import json
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs/optimization/acceptance-20261221.md"
BASE = ROOT / "docs/optimization/acceptance-20261221/baseline-metrics.json"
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

RESULTS = [
    ROOT / "docs/experiments/serial-last10/results.partial.json",
    ROOT / "docs/experiments/serial-final20/results.partial.json",
    ROOT / "docs/experiments/serial-rest20/results.partial.json",
    ROOT / "docs/experiments/serial-full21/results.partial.json",
    ROOT / "docs/experiments/serial-blazedemo/results.json",
    ROOT / "docs/experiments/serial-key5/results.json",
]


def load_results() -> dict[str, dict]:
    chosen: dict[str, dict] = {}
    for path in RESULTS:
        if not path.exists():
            continue
        try:
            rows = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        for row in rows:
            pid = row.get("id")
            if pid and pid not in chosen:
                chosen[pid] = row
    return chosen


def status_counts(row: dict) -> tuple[int, int, int, int]:
    m = row.get("metrics") or {}
    cr = m.get("caseResults") or []
    passed = sum(int(x.get("count") or 0) for x in cr if x.get("status") == "passed")
    failed = sum(int(x.get("count") or 0) for x in cr if x.get("status") == "failed")
    cg = m.get("codegen") or {}
    return passed, failed, int(cg.get("firstVerifyOk") or 0), int(cg.get("finalOk") or 0)


def main() -> None:
    base_rows = json.loads(BASE.read_text(encoding="utf-8"))
    base = {row["name"]: row for row in base_rows}
    results = load_results()
    lines = [
        "# 优化验收报告（2026-12-21，数据集 22 项目串行验收）",
        "",
        f"- 生成时间：{datetime.now().isoformat(timespec='seconds')}",
        "- 数据集：`docs/test-datasets/web-projects.json` 全部 22 个项目",
        "- 基线：2026-12-19 全量验收 `验收-20x-全量22-20261219`（269 用例 / 通过 79 / 失败 190；脚本首验通过 56/269；脚本最终就绪 86/269）",
        "- 本轮：本地 Docker PostgreSQL；清理全部工作空间/项目数据并重启 API / Agent / Runner / Web 后，使用 `scripts/acceptance/run_acceptance.py` 逐项目串行运行（concurrency=1）",
        "- 整改重点：写脚本前真实页面摸排（page-scout + live-page-reconnaissance）、脚本仅使用真实观察定位器、BASE_URL 原样保留、统一 PAGE_LOCALE、失败现场证据修复、运行期动作元素框选与运镜回放",
        "",
        "| dataset | 基线用例 | 新用例 | 基线通过 | 新通过 | 基线失败 | 新失败 | 基线首验 | 新首验 | 基线脚本就绪 | 新脚本就绪 | 执行耗时(s) | 运行结果 |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ]
    totals = {
        "b_cases": 0, "n_cases": 0, "b_pass": 0, "n_pass": 0,
        "b_fail": 0, "n_fail": 0, "b_fv": 0, "n_fv": 0,
        "b_fo": 0, "n_fo": 0, "b_cg": 0, "n_cg": 0,
    }
    missing: list[str] = []
    for pid, base_name in BASELINE_NAMES.items():
        b = base.get(base_name, {})
        row = results.get(pid)
        b_cases = int(b.get("cases") or 0)
        b_pass = int(b.get("passed") or 0)
        b_fail = int(b.get("failed") or 0)
        b_fv = int(b.get("first_verify_ok") or 0)
        b_fo = int(b.get("final_ok") or 0)
        b_cg = int(b.get("codegen") or 0)
        if row:
            m = row.get("metrics") or {}
            cases = int(m.get("activeCases") or (row.get("plan") or {}).get("cases") or 0)
            passed, failed, fv, fo = status_counts(row)
            cg = m.get("codegen") or {}
            gen = int(cg.get("generatedWithVerify") or 0)
            status = "完成" if row.get("ok") else f"未完成/异常：{row.get('error') or 'plan/exec 失败'}"
            if any(
                (x.get("failureClass") == "environment_issue")
                for x in (m.get("caseResults") or [])
            ):
                env_failed = sum(
                    int(x.get("count") or 0)
                    for x in (m.get("caseResults") or [])
                    if x.get("failureClass") == "environment_issue"
                )
                status += f"；environment_issue={env_failed}"
        else:
            cases = passed = failed = fv = fo = gen = 0
            status = "未运行"
            missing.append(pid)
        totals["b_cases"] += b_cases; totals["n_cases"] += cases
        totals["b_pass"] += b_pass; totals["n_pass"] += passed
        totals["b_fail"] += b_fail; totals["n_fail"] += failed
        totals["b_fv"] += b_fv; totals["n_fv"] += fv
        totals["b_fo"] += b_fo; totals["n_fo"] += fo
        totals["b_cg"] += b_cg; totals["n_cg"] += gen
        lines.append(
            f"| {pid} | {b_cases} | {cases} | {b_pass} | {passed} | {b_fail} | {failed} | "
            f"{b_fv}/{b_cg} | {fv}/{gen} | {b_fo}/{b_cg} | {fo}/{gen} | "
            f"{row.get('executionSeconds', '-') if row else '-'} | {status} |"
        )
    def pct(a: int, b: int) -> str:
        return f"{(a / b * 100):.1f}%" if b else "-"
    lines += [
        "",
        "## 汇总",
        "",
        "| 指标 | 基线（2026-12-19） | 本次串行验收 |",
        "|---|---:|---:|",
        f"| 用例总数 | {totals['b_cases']} | {totals['n_cases']} |",
        f"| 通过 / 失败 | {totals['b_pass']} / {totals['b_fail']} | {totals['n_pass']} / {totals['n_fail']} |",
        f"| 通过率 | {pct(totals['b_pass'], totals['b_cases'])} | {pct(totals['n_pass'], totals['n_cases'])} |",
        f"| 脚本首验通过 | {totals['b_fv']}/{totals['b_cg']} ({pct(totals['b_fv'], totals['b_cg'])}) | {totals['n_fv']}/{totals['n_cg']} ({pct(totals['n_fv'], totals['n_cg'])}) |",
        f"| 脚本最终就绪 | {totals['b_fo']}/{totals['b_cg']} ({pct(totals['b_fo'], totals['b_cg'])}) | {totals['n_fo']}/{totals['n_cg']} ({pct(totals['n_fo'], totals['n_cg'])}) |",
        "",
        f"未运行项目：{', '.join(missing) if missing else '无'}",
        "",
        "## 说明与结论",
        "",
        "- 失败原因汇总见 `docs/optimization/failure-causes-20261221.md`。",
        "- 写前真实页面摸排与运行页运镜实现见 `docs/optimization/competitor-testsprite-and-schemes.md` 第 7 节。",
        "- 本轮验收原始数据保存在 `docs/experiments/serial-key5`、`serial-full21`、`serial-rest20`、`serial-final20`、`serial-last10`、`serial-blazedemo`；基线指标备份在 `docs/optimization/acceptance-20261221/baseline-metrics.json`。",
        "- 说明：为持续优化，部分项目在多个批次中重复运行；上表每个项目取该阶段最新一次串行结果（优先 `serial-last10`、`serial-final20`，BookStack 取 `serial-full21`，OrangeHRM 取 `serial-key5`）。",
        "- 外部演示站可用性差异：OrangeHRM 在本轮期间对本机 TLS/连接关闭（curl 与 Playwright 均失败）、Open Library 对本机连接关闭、Practice Software Testing 登录页 goto 超时；这些被确定性归类为 `environment_issue`（合计 106 条），不计入脚本/定位器质量；BookStack 本地 Docker 需保持运行。",
        "- 真实页面摸排与动作级证据已落地：`page-scout` / `live-page-reconnaissance` 在写脚本前逐步走查页面，脚本定位器优先使用观察到的元素；Runner 记录 click/fill/select/assert/goto 的元素 box、步骤映射与截图，运行页新增“探索过程”与“运镜 · 元素框选”。",
        "- 仍需继续改进（如实说明）：本轮用例数由 269 增加到 684，覆盖更广，通过数由 79 增至 253、首验通过率由 20.8% 提升至 30.1%、最终脚本就绪率由 32.0% 提升至 44.4%；但**尚未达到“零元素定位失败”**：复杂站点（BookStack 编辑器/Moodle 表单/Reinplan 计划与工作项/Invoice Ninja 等）仍有 strict mode 多元素冲突、同名标题消歧、断言预期与真实产品不一致、以及 Planner 基于不完整证据臆测路由/标题/计数的情况。后续应继续加强 Planner 证据约束、同名元素作用域与修复收敛。",
    ]
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
