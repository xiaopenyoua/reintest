#!/usr/bin/env python3
"""Runtime-agent acceptance harness reusing existing natural-language test cases.

This bypasses project/session/plan generation and dispatches already-applied
plan versions through the runtime browser agent execution pipeline.
"""
import argparse
import hashlib
import json
import secrets
import subprocess
import time
from datetime import datetime
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[2]
DB = "postgres://postgres:reintest@127.0.0.1:55432/reintest_db_local"
PSQL = "/opt/homebrew/opt/libpq/bin/psql"
if not Path(PSQL).exists():
    PSQL = "psql"
API_BASE = "http://127.0.0.1:36023"


def log(msg):
    print(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


def sql(query, timeout=60):
    for attempt in range(5):
        res = subprocess.run(
            [PSQL, DB, "-At", "-F", "\x1f", "-c", query],
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        if res.returncode == 0:
            return [line.split("\x1f") for line in res.stdout.splitlines() if line]
        if "connection" in res.stderr.lower() or "too many clients" in res.stderr.lower():
            time.sleep(2 + attempt * 2)
            continue
        raise RuntimeError(res.stderr[:800])
    raise RuntimeError("psql failed")


def sql_one(query):
    rows = sql(query)
    return rows[0][0] if rows else None


def esc(value):
    return "'" + str(value).replace("'", "''") + "'"


def create_api_key(workspace_id):
    admin = sql_one("select id from users where email='admin@rdev.tech' limit 1")
    if not admin:
        admin = sql_one("select id from users order by created_at limit 1")
    token = "rnt_runtime_" + secrets.token_hex(18)
    key_hash = hashlib.sha256(token.encode()).hexdigest()
    sql(
        "insert into api_keys (workspace_id, user_id, name, prefix, key_hash) values ("
        f"{esc(workspace_id)}, {esc(admin)}, 'runtime-acceptance', {esc(token[:12])}, {esc(key_hash)})"
    )
    return token


def find_project_for_dataset(project):
    name = str(project.get("name") or "").replace("'", "''")
    rows = sql(
        f"""
        select p.id, w.id, pv.id, e.id, e.name
        from projects p
        join workspaces w on w.id = p.workspace_id
        join plans pl on pl.project_id = p.id
        join plan_versions pv on pv.plan_id = pl.id
        left join environments e on e.project_id = p.id
        where p.name = '{name}' and pv.status = 'applied'
        order by p.created_at desc, pv.version desc
        limit 1
        """
    )
    if not rows:
        return None
    project_id, workspace_id, plan_version_id, env_id, env_name = rows[0]
    return {
        "projectId": project_id,
        "workspaceId": workspace_id,
        "planVersionId": plan_version_id,
        "environmentId": env_id or None,
        "environmentName": env_name or None,
    }


def load_cases(plan_version_id):
    rows = sql(
        f"""
        select tc.case_key, tc.title, count(s.id)
        from test_cases tc
        left join test_case_steps s on s.test_case_id = tc.id
        where tc.plan_version_id = {esc(plan_version_id)}
        group by tc.case_key, tc.title
        order by tc.case_key
        """
    )
    return [
        {"caseKey": row[0], "title": row[1], "steps": int(row[2] or 0)}
        for row in rows
    ]


def pick_cases(cases, limit):
    if limit <= 0 or limit >= len(cases):
        return cases
    ordered = sorted(cases, key=lambda c: (c["steps"], c["caseKey"]))
    if limit == 1:
        return [ordered[0]]
    picked = []
    for i in range(limit):
        idx = round(i * (len(ordered) - 1) / (limit - 1))
        case = ordered[idx]
        if case not in picked:
            picked.append(case)
    # fill any duplicate slots with remaining shortest cases
    for case in ordered:
        if len(picked) >= limit:
            break
        if case not in picked:
            picked.append(case)
    return picked


def run_project(project, args):
    found = find_project_for_dataset(project)
    if not found:
        return {"id": project["id"], "name": project.get("name"), "ok": False, "error": "no applied plan version"}
    cases = load_cases(found["planVersionId"])
    selected = pick_cases(cases, args.cases_per_project)
    if not selected:
        return {"id": project["id"], "name": project.get("name"), "ok": False, "error": "no test cases"}
    token = create_api_key(found["workspaceId"])
    session = requests.Session()
    session.headers.update({"x-api-key": token, "content-type": "application/json"})
    payload = {"caseKeys": [c["caseKey"] for c in selected]}
    if found.get("environmentId"):
        payload["environmentId"] = found["environmentId"]
    started = time.time()
    response = session.post(
        f"{API_BASE}/v1/projects/{found['projectId']}/test-cases/run",
        json=payload,
        timeout=60,
    )
    if response.status_code >= 400:
        return {
            "id": project["id"],
            "name": project.get("name"),
            "ok": False,
            "error": f"dispatch {response.status_code}: {response.text[:300]}",
            "planVersionId": found["planVersionId"],
        }
    execution_id = response.json()["execution"]["executionId"]
    log(f"{project['id']}: dispatched {len(selected)}/{len(cases)} cases -> {execution_id}")
    result = {
        "id": project["id"],
        "name": project.get("name"),
        "url": project.get("url"),
        "ok": True,
        "executionId": execution_id,
        "projectId": found["projectId"],
        "planVersionId": found["planVersionId"],
        "totalCases": len(cases),
        "selectedCases": selected,
        "startedAt": datetime.now().isoformat(),
    }
    deadline = time.time() + args.timeout_min * 60
    last_log = 0
    while time.time() < deadline:
        time.sleep(5)
        status = sql_one(
            f"select status from executions where id = {esc(execution_id)}"
        )
        if time.time() - last_log >= 30:
            last_log = time.time()
            counts = sql_one(
                f"select count(*) filter (where status='passed')::int || '/' || count(*)::int "
                f"from execution_case_results where execution_id = {esc(execution_id)}"
            )
            log(f"{project['id']}: execution {status} passed {counts} ({int(time.time()-started)}s)")
        if status in ("completed", "failed", "cancelled"):
            break
    status = sql_one(f"select status from executions where id = {esc(execution_id)}")
    case_rows = sql(
        f"""
        select case_key, status, failure_class,
               regexp_replace(left(coalesce(failure_error, failure_signature, ''), 500), E'[\n\r]+', ' ', 'g'),
               duration_ms,
               (select count(*) from execution_touches t where t.case_result_id = c.id)
        from execution_case_results c
        where execution_id = {esc(execution_id)}
        order by case_key
        """
    )
    grounding_rows = sql(
        f"""
        select key, jsonb_array_length(coalesce(value->'pages','[]'::jsonb)),
               jsonb_array_length(coalesce(value->'actions','[]'::jsonb)),
               coalesce(value->>'status','')
        from executions,
        jsonb_each(coalesce(stats->'grounding','{{}}'::jsonb))
        where executions.id = {esc(execution_id)}
        """
    )
    grounding_map = {row[0]: {"pages": int(row[1] or 0), "actions": int(row[2] or 0), "status": row[3]} for row in grounding_rows}
    case_results = []
    for row in case_rows:
        case_results.append(
            {
                "caseKey": row[0],
                "status": row[1],
                "failureClass": row[2] or None,
                "failure": row[3] or None,
                "durationMs": int(row[4]) if row[4] else None,
                "touches": int(row[5] or 0),
                "grounding": grounding_map.get(row[0], {}),
            }
        )
    result.update(
        {
            "status": status,
            "completed": status in ("completed", "failed"),
            "elapsedSec": round(time.time() - started, 1),
            "cases": case_results,
            "passed": sum(1 for c in case_results if c["status"] == "passed"),
            "failed": sum(1 for c in case_results if c["status"] != "passed"),
            "failureClasses": sorted(
                {c["failureClass"] for c in case_results if c["failureClass"]}
            ),
        }
    )
    log(
        f"{project['id']}: done {result['passed']}/{len(case_results)} passed in {result['elapsedSec']}s"
    )
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace", default=None)
    parser.add_argument("--projects", default="all")
    parser.add_argument("--cases-per-project", type=int, default=2)
    parser.add_argument("--timeout-min", type=int, default=35)
    parser.add_argument("--out-dir", default=None)
    args = parser.parse_args()
    dataset = json.loads((ROOT / "docs/test-datasets/web-projects.json").read_text(encoding="utf-8"))
    projects = dataset["projects"]
    if args.projects != "all":
        wanted = {x.strip() for x in args.projects.split(",") if x.strip()}
        projects = [p for p in projects if p["id"] in wanted or p.get("name") in wanted]
    name = args.workspace or f"runtime-acceptance-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
    out_dir = Path(args.out_dir) if args.out_dir else ROOT / "docs/experiments" / name
    out_dir.mkdir(parents=True, exist_ok=True)
    results = []
    for project in projects:
        try:
            res = run_project(project, args)
        except Exception as error:
            res = {"id": project["id"], "name": project.get("name"), "ok": False, "error": str(error)}
            log(f"{project['id']}: error {error}")
        results.append(res)
        (out_dir / "results.partial.json").write_text(
            json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    (out_dir / "results.json").write_text(
        json.dumps(
            {
                "generatedAt": datetime.now().isoformat(),
                "mode": "runtime-agent",
                "workspace": name,
                "results": results,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    # summary markdown
    lines = [
        f"# Runtime Agent 验收 — {name}",
        "",
        f"- 生成时间：{datetime.now().isoformat()}",
        f"- 模式：runtime agent（复用既有自然语言用例，未重新生成用例）",
        f"- 每项目取样用例数上限：{args.cases_per_project}",
        "",
        "| 项目 | 用例 | 通过 | 失败 | 失败分类 | 耗时(s) | 状态 |",
        "|---|---:|---:|---:|---|---:|---|",
    ]
    total_cases = total_passed = 0
    for r in results:
        if not r.get("ok"):
            lines.append(f"| {r['id']} | - | - | - | - | - | {r.get('error')} |")
            continue
        total_cases += len(r.get("cases", []))
        total_passed += r.get("passed", 0)
        lines.append(
            f"| {r['id']} | {len(r.get('cases', []))} | {r.get('passed', 0)} | {r.get('failed', 0)} | "
            f"{', '.join(r.get('failureClasses', [])) or '-'} | {r.get('elapsedSec', 0)} | {r.get('status')} |"
        )
    lines += ["", f"- 合计：{total_passed}/{total_cases} 通过（{total_cases and round(total_passed*100/total_cases,1) or 0}%）"]
    (out_dir / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    log(f"wrote results to {out_dir}")


if __name__ == "__main__":
    main()
