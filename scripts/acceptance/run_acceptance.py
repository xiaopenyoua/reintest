#!/usr/bin/env python3
"""Drives the full Reintest acceptance flow for dataset projects via the API.

For every dataset project:
  1. create project + environment + (optional) account credentials
  2. open a session and send a coverage-oriented exploration/planning prompt
  3. auto-handle pending cards (confirm / question / secret)
  4. apply the proposed plan with run=true
  5. wait for the initial execution to reach a terminal state
  6. (optional) trigger the run-page "让 Agent 看看" heal flow and record results

All state comes from the real platform processes (API / agent / runner) and the
database; the script only orchestrates the same REST calls the UI makes.
"""

import argparse
import concurrent.futures
import hashlib
import json
import os
import secrets
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[2]
ENV_PATH = ROOT / ".env"


def load_env(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        out[key.strip()] = value.strip().strip('"').strip("'")
    return out


ENV = load_env(ENV_PATH)
DATABASE_URL = ENV["DATABASE_URL"]
API_BASE = ENV.get("ACCEPTANCE_API_BASE", "http://127.0.0.1:36023")
PSQL = "/opt/homebrew/opt/libpq/bin/psql"
if not Path(PSQL).exists():
    PSQL = "psql"

print_lock = threading.Lock()


def log(msg: str) -> None:
    with print_lock:
        ts = datetime.now().strftime("%H:%M:%S")
        print(f"[{ts}] {msg}", flush=True)


def esc(value: str | None) -> str:
    if value is None:
        return "null"
    return "'" + str(value).replace("'", "''") + "'"


def sql(query: str, timeout: int = 30) -> list[list[str]]:
    last_error = ""
    for attempt in range(10):
        result = subprocess.run(
            [PSQL, DATABASE_URL, "-At", "-F", "\x1f", "-c", query],
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        if result.returncode == 0:
            rows = []
            for line in result.stdout.splitlines():
                if line == "":
                    continue
                rows.append(line.split("\x1f"))
            return rows
        last_error = result.stderr.strip()
        if "too many clients" in last_error or "connection" in last_error.lower() or "timeout" in last_error.lower():
            time.sleep(min(2 + attempt * 2, 12))
            continue
        break
    raise RuntimeError(f"psql failed: {last_error[:500]}\nSQL: {query[:500]}")


def sql_one(query: str) -> str | None:
    rows = sql(query)
    if not rows:
        return None
    return rows[0][0]


class Api:
    def __init__(self, key: str):
        self.key = key
        self.session = requests.Session()
        self.session.headers.update({"x-api-key": key, "content-type": "application/json"})

    def request(self, method: str, path: str, timeout: int = 60, **kwargs):
        url = f"{API_BASE}{path}"
        for attempt in range(3):
            try:
                resp = self.session.request(method, url, timeout=timeout, **kwargs)
                break
            except requests.RequestException as error:
                if attempt == 2:
                    raise
                time.sleep(2)
                error = error  # retry
        if resp.status_code >= 400:
            try:
                body = resp.json()
            except Exception:
                body = resp.text[:300]
            raise RuntimeError(f"{method} {path} -> {resp.status_code}: {body}")
        if resp.status_code == 204:
            return None
        try:
            return resp.json()
        except Exception:
            return resp.text


def setup_workspace(name: str) -> tuple[str, Api]:
    admin_id = sql_one("select id from users where email='admin@rdev.tech' limit 1")
    if not admin_id:
        admin_id = sql_one("select id from users order by created_at limit 1")
    if not admin_id:
        raise RuntimeError("no admin user")
    rows = sql(
        f"insert into workspaces (name, created_by) values ({esc(name)}, {esc(admin_id)}) returning id"
    )
    workspace_id = rows[0][0]
    sql(
        f"insert into memberships (workspace_id, user_id, role) values ({esc(workspace_id)}, {esc(admin_id)}, 'owner')"
    )
    token = "rnt_acc_" + secrets.token_hex(20)
    key_hash = hashlib.sha256(token.encode()).hexdigest()
    sql(
        "insert into api_keys (workspace_id, user_id, name, prefix, key_hash) values ("
        f"{esc(workspace_id)}, {esc(admin_id)}, 'acceptance-harness', {esc(token[:12])}, {esc(key_hash)})"
    )
    return workspace_id, Api(token)


def build_prompt(project: dict) -> str:
    name = project.get("name") or project["id"]
    url = project["url"]
    login = project.get("login") or {}
    login_required = bool(login.get("required"))
    creds = login.get("credentials") or []
    login_url = login.get("loginUrl") or url
    focus = "、".join(project.get("testFocus") or [])
    docs = project.get("docs") or []
    repo = project.get("repo")
    parts = [
        f"请探索 {name}（{url}）并规划完整的自然语言测试用例。",
        f"重点功能：{focus}。" if focus else "",
    ]
    if login_required and creds:
        parts.append(
            f"该站点需要登录，登录入口：{login_url}，测试账号已配置（用户名 {creds[0].get('username')}），密码已存入环境密钥库，请直接使用该单账号，不要切换或注册其他账号。"
        )
    elif login.get("loginUrl"):
        parts.append(
            f"站点包含登录/注册入口（{login.get('loginUrl')}），请按页面实际入口区分免登录可验证部分与需要账号的部分，不要注册第二个账号。"
        )
    else:
        parts.append("免登录站点，请按页面实际入口验证。")
    parts.append(
        "请先探索站点并规划覆盖全面的测试用例：覆盖主要功能区域与核心用户流程、增删改查/表单校验与异常、搜索/筛选/空态、登录与会话（若适用）以及关键边界场景。"
        "用例应相互独立、可单独执行；需要创建数据时使用唯一前缀并在用例中考虑清理；不要破坏站点既有数据。"
    )
    if docs:
        parts.append("参考文档：" + "、".join(docs[:3]) + "。")
    if repo:
        parts.append(f"关联源码仓库：{repo}。")
    return "".join(parts)


def wait_for_idle_or_proposal(api: Api, session_id: str, timeout_s: int, log_prefix: str, credentials: dict | None = None) -> dict:
    started = time.time()
    deadline = started + timeout_s
    idle_since = None
    nudges = 0
    handled_pending: set[str] = set()
    while time.time() < deadline:
        try:
            pending = api.request("GET", f"/v1/sessions/{session_id}/pending-actions?status=proposed&limit=20")
            for item in pending.get("pendingActions", []):
                pid = item["id"]
                if pid in handled_pending:
                    continue
                handled_pending.add(pid)
                handle_pending(api, item, session_id, log_prefix, credentials or {})
        except Exception as error:
            log(f"{log_prefix} pending poll error: {error}")
        rows = sql(
            f"select status from agent_sessions where id={esc(session_id)}"
        )
        status = rows[0][0] if rows else "missing"
        proposed = sql(
            "select pv.id, pv.version, (select count(*) from test_cases tc where tc.plan_version_id=pv.id) from plan_versions pv "
            "join plans pl on pl.id=pv.plan_id "
            f"where pl.project_id=(select project_id from agent_sessions where id={esc(session_id)}) "
            "and pv.status='proposed' order by pv.version desc limit 1"
        )
        if status == "idle" and proposed:
            return {"planVersionId": proposed[0][0], "version": int(proposed[0][1]), "cases": int(proposed[0][2])}
        if status == "idle":
            if idle_since is None:
                idle_since = time.time()
            elif time.time() - idle_since > 45:
                if nudges < 2:
                    nudges += 1
                    log(f"{log_prefix} idle without proposal; nudge #{nudges}")
                    api.request(
                        "POST",
                        f"/v1/sessions/{session_id}/messages",
                        json={"text": "请继续完成探索并提交待审阅的测试用例提案，覆盖已探索的全部主要功能与关键异常。"},
                    )
                    idle_since = None
                else:
                    # still idle: check once more in a few seconds and then fail
                    if time.time() - idle_since > 90:
                        raise RuntimeError("session idle without any proposed plan")
        else:
            idle_since = None
        time.sleep(6)
    raise TimeoutError("planning timed out")


def handle_pending(api: Api, item: dict, session_id: str, log_prefix: str, credentials: dict) -> None:
    pid = item["id"]
    kind = item.get("kind")
    tool = item.get("toolName")
    try:
        detail = api.request("GET", f"/v1/pending-actions/{pid}")
    except Exception:
        detail = item
    args = detail.get("args") or {}
    try:
        if kind == "secret":
            creds = credentials or {}
            if creds.get("username") and creds.get("password"):
                api.request(
                    "POST",
                    f"/v1/pending-actions/{pid}/secret",
                    json={
                        "username": creds.get("username"),
                        "password": creds.get("password"),
                        "loginUrl": creds.get("loginUrl"),
                    },
                )
                log(f"{log_prefix} submitted secret card {pid}")
            else:
                api.request("POST", f"/v1/pending-actions/{pid}/reject", json={"reason": "数据集未提供测试账号密码"})
                log(f"{log_prefix} rejected secret card {pid} (no credentials)")
        elif kind == "question":
            questions = args.get("questions") if isinstance(args, dict) else []
            answers: dict[str, str] = {}
            for q in questions or []:
                qid = q.get("id")
                options = q.get("options") or []
                chosen = None
                for option in options:
                    if isinstance(option, dict) and option.get("recommended"):
                        chosen = option
                        break
                if chosen is None and options:
                    chosen = options[0]
                if qid and isinstance(chosen, dict):
                    label = chosen.get("label") or chosen.get("value") or chosen.get("text")
                    if label:
                        answers[qid] = str(label)
            if answers:
                api.request("POST", f"/v1/pending-actions/{pid}/answer", json={"answers": answers})
                log(f"{log_prefix} answered question card {pid}: {list(answers.keys())}")
            else:
                api.request("POST", f"/v1/pending-actions/{pid}/reject", json={"reason": "无需额外配置，按环境已配置信息继续"})
                log(f"{log_prefix} rejected empty question card {pid}")
        elif kind == "confirm":
            api.request("POST", f"/v1/pending-actions/{pid}/confirm", json={})
            log(f"{log_prefix} confirmed card {pid} ({tool})")
        else:
            log(f"{log_prefix} unknown pending kind {kind} ({tool})")
    except Exception as error:
        log(f"{log_prefix} failed handling pending {kind}/{tool}: {error}")


def poll_execution(execution_id: str, timeout_s: int, log_prefix: str) -> dict:
    deadline = time.time() + timeout_s
    last_log = 0
    while time.time() < deadline:
        rows = sql(
            "select status, expected_count, completed_count, updated_at from executions "
            f"where id={esc(execution_id)}"
        )
        if not rows:
            return {"status": "missing"}
        status, expected, completed, updated = rows[0][0], int(rows[0][1]), int(rows[0][2]), rows[0][3]
        if time.time() - last_log > 30:
            last_log = time.time()
            done = sql(
                "select count(*) filter (where status='passed'), count(*) filter (where status='failed') "
                f"from execution_case_results where execution_id={esc(execution_id)}"
            )
            log(
                f"{log_prefix} exec {execution_id[:8]} {status} {completed}/{expected} "
                f"passed={done[0][0] if done else '?'} failed={done[0][1] if done else '?'}"
            )
        if status in ("completed", "failed", "cancelled"):
            if completed >= expected or status in ("completed", "failed", "cancelled"):
                return {"status": status, "expected": expected, "completed": completed}
        time.sleep(8)
    return {"status": "timeout", "expected": None, "completed": None}


def collect_project_metrics(project_id: str, execution_id: str | None, planning: dict, heal_info: dict | None) -> dict:
    metrics: dict = {"projectId": project_id, "planning": planning, "heal": heal_info or {}}
    metrics["activeCases"] = int(
        sql_one(
            "select count(*) from test_cases tc join plan_versions pv on pv.id=tc.plan_version_id "
            "join plans pl on pl.id=pv.plan_id and pv.version=pl.active_version "
            f"where pl.project_id={esc(project_id)}"
        )
        or 0
    )
    metrics["planVersions"] = int(
        sql_one(
            "select count(*) from plan_versions pv join plans pl on pl.id=pv.plan_id "
            f"where pl.project_id={esc(project_id)}"
        )
        or 0
    )
    metrics["briefs"] = int(
        sql_one(
            "select count(*) from session_events se join agent_sessions s on s.id=se.session_id "
            f"where s.project_id={esc(project_id)} and se.type='evidence_brief'"
        )
        or 0
    )
    agent_runs = sql(
        "select se.payload->>'agentKey', se.payload->>'status', count(*) from session_events se "
        "join agent_sessions s on s.id=se.session_id "
        f"where s.project_id={esc(project_id)} and se.type='agent_run_finished' group by 1,2"
    )
    metrics["agentRuns"] = [
        {"agent": r[0], "status": r[1], "count": int(r[2])} for r in agent_runs
    ]
    if execution_id:
        statuses = sql(
            "select status, failure_class, count(*) from execution_case_results "
            f"where execution_id={esc(execution_id)} group by 1,2"
        )
        metrics["caseResults"] = [
            {"status": r[0], "failureClass": r[1] or None, "count": int(r[2])} for r in statuses
        ]
        cg = sql(
            "select count(*), count(*) filter (where reused), "
            "count(*) filter (where not reused and first_verify_ok is not null), "
            "count(*) filter (where not reused and first_verify_ok = true), "
            "count(*) filter (where not reused and final_ok = true), "
            "coalesce(sum(tokens_total),0), coalesce(avg(repair_rounds),0), "
            "count(*) filter (where not reused and final_ok = false) "
            f"from eval_codegen_runs where execution_id={esc(execution_id)}"
        )
        if cg:
            r = cg[0]
            metrics["codegen"] = {
                "total": int(r[0]),
                "reused": int(r[1]),
                "generatedWithVerify": int(r[2]),
                "firstVerifyOk": int(r[3]),
                "finalOk": int(r[4]),
                "tokensTotal": int(r[5]),
                "avgRepairRounds": float(r[6]),
                "finalFailed": int(r[7]),
            }
        metrics["casesWithCode"] = int(
            sql_one(
                "select count(*) from test_cases tc join plan_versions pv on pv.id=tc.plan_version_id "
                "join plans pl on pl.id=pv.plan_id and pv.version=pl.active_version "
                f"where pl.project_id={esc(project_id)} and tc.generated_code is not null"
            )
            or 0
        )
        metrics["scriptsValidated"] = int(
            sql_one(
                "select count(*) from test_cases tc join plan_versions pv on pv.id=tc.plan_version_id "
                "join plans pl on pl.id=pv.plan_id and pv.version=pl.active_version "
                f"where pl.project_id={esc(project_id)} and tc.script_status='validated'"
            )
            or 0
        )
        metrics["scriptFailureKinds"] = [
            {"kind": r[0] or "none", "count": int(r[1])}
            for r in sql(
                "select script_failure_kind, count(*) from test_cases tc "
                "join plan_versions pv on pv.id=tc.plan_version_id "
                "join plans pl on pl.id=pv.plan_id and pv.version=pl.active_version "
                f"where pl.project_id={esc(project_id)} group by 1"
            )
        ]
    return metrics


def heal_phase(api: Api, execution_id: str, timeout_s: int, log_prefix: str) -> dict:
    info: dict = {}
    try:
        resp = api.request("POST", f"/v1/executions/{execution_id}/heal", json={})
        info["start"] = resp
    except Exception as error:
        info["startError"] = str(error)
        return info
    deadline = time.time() + timeout_s
    healed_cases: list[str] = []
    applied_proposals: set[str] = set()
    env_row = sql(f"select coalesce(environment_id::text,'') from executions where id={esc(execution_id)}")
    env_id = env_row[0][0] if env_row else ""
    while time.time() < deadline:
        try:
            api.request("GET", f"/v1/executions/{execution_id}")
        except Exception:
            pass
        awaiting = sql(
            "select plan_version_id, case_key from heal_runs "
            f"where execution_id={esc(execution_id)} and status='awaiting_approval' "
            "and plan_version_id is not null"
        )
        awaiting_by_version: dict[str, list[str]] = {}
        for pv_id, case_key in awaiting:
            awaiting_by_version.setdefault(pv_id, []).append(case_key)
        for pv_id, case_keys in awaiting_by_version.items():
            case_key = ",".join(case_keys)
            if pv_id in applied_proposals:
                continue
            applied_proposals.add(pv_id)
            try:
                project_for_apply = sql_one(
                    f"select project_id from executions where id={esc(execution_id)}"
                )
                heal_apply_body = {
                    "planVersionId": pv_id,
                    "caseKeys": case_keys,
                    "run": True,
                }
                if env_id:
                    heal_apply_body["environmentId"] = env_id
                api.request(
                    "POST",
                    f"/v1/projects/{project_for_apply}/plan/apply",
                    json=heal_apply_body,
                )
                log(f"{log_prefix} applied heal proposal {pv_id[:8]} for {case_key}")
            except Exception as error:
                log(f"{log_prefix} failed to apply heal proposal {pv_id[:8]}: {error}")
        rows = sql(
            "select h.case_key, h.status, h.classification, h.verify_case_result_id, "
            "coalesce(r.status::text,'') "
            "from heal_runs h left join execution_case_results r on r.id=h.verify_case_result_id "
            f"where h.execution_id={esc(execution_id)} order by h.created_at"
        )
        running = [r for r in rows if r[1] in ("queued", "running", "verifying", "awaiting_approval")]
        if rows and not running:
            break
        time.sleep(10)
    rows = sql(
        "select h.case_key, h.status, h.classification, coalesce(r.status::text,'') "
        "from heal_runs h left join execution_case_results r on r.id=h.verify_case_result_id "
        f"where h.execution_id={esc(execution_id)} order by h.created_at"
    )
    info["healRuns"] = [
        {"caseKey": r[0], "status": r[1], "classification": r[2], "verifyStatus": r[3]}
        for r in rows
    ]
    healed_cases = [r[0] for r in rows if r[3] == "passed"]
    info["healedCount"] = len(healed_cases)
    info["healedCases"] = healed_cases
    info["failedHeals"] = len([r for r in rows if r[1] in ("failed", "escalated", "skipped")])
    return info


def run_project(dataset: dict, workspace_id: str, api: Api, args) -> dict:
    slug = dataset["id"]
    prefix = f"[{slug}]"
    result: dict = {"id": slug, "name": dataset.get("name"), "url": dataset.get("url"), "ok": False}
    started = time.time()
    try:
        login = dataset.get("login") or {}
        creds = (login.get("credentials") or [{}])[0] if login.get("credentials") else {}
        login_url = login.get("loginUrl") or dataset.get("url")
        project = api.request(
            "POST",
            "/v1/projects",
            json={
                "workspaceId": workspace_id,
                "name": dataset.get("name") or slug,
                "baseUrl": dataset["url"],
            },
        )
        project_id = project["id"]
        result["projectId"] = project_id
        sql(f"update projects set status='created', updated_at=now() where id={esc(project_id)}")
        envs = api.request("GET", f"/v1/projects/{project_id}/environments")
        if not envs:
            raise RuntimeError("no environment created")
        env = envs[0]
        env_id = env["id"]
        result["environmentId"] = env_id
        variables = {}
        if login.get("loginUrl") or login.get("required"):
            variables["login"] = {"url": login_url}
        if variables:
            api.request(
                "PATCH",
                f"/v1/projects/{project_id}/environments/{env_id}",
                json={"variables": variables},
            )
        if login.get("required") and creds.get("username") and creds.get("password"):
            api.request(
                "PUT",
                f"/v1/projects/{project_id}/environments/{env_id}/account",
                json={"username": creds["username"], "password": creds["password"]},
            )
        session = api.request(
            "POST",
            f"/v1/projects/{project_id}/sessions",
            json={"title": f"验收 {dataset.get('name') or slug}"},
        )
        session_id = session["id"]
        result["sessionId"] = session_id
        api.request("PATCH", f"/v1/sessions/{session_id}/environment", json={"environmentId": env_id})
        pending_credentials = {
            "username": creds.get("username"),
            "password": creds.get("password"),
            "loginUrl": login_url,
        }
        prompt = build_prompt(dataset)
        api.request("POST", f"/v1/sessions/{session_id}/messages", json={"text": prompt})
        plan_started = time.time()
        plan = wait_for_idle_or_proposal(
            api, session_id, args.plan_timeout_min * 60, prefix, pending_credentials
        )
        result["planningSeconds"] = round(time.time() - plan_started, 1)
        result["plan"] = plan
        log(f"{prefix} plan proposed: v{plan['version']} cases={plan['cases']}")
        apply_body = {
            "planVersionId": plan["planVersionId"],
            "run": True,
            "environmentId": env_id,
        }
        if args.experiment_tag:
            apply_body["experimentTag"] = args.experiment_tag
        applied = api.request(
            "POST",
            f"/v1/projects/{project_id}/plan/apply",
            json=apply_body,
        )
        execution_id = applied.get("executionId")
        result["executionId"] = execution_id
        if not execution_id:
            raise RuntimeError(f"plan applied without execution: {applied}")
        exec_started = time.time()
        exec_state = poll_execution(execution_id, args.exec_timeout_min * 60, prefix)
        result["executionSeconds"] = round(time.time() - exec_started, 1)
        result["execution"] = exec_state
        heal_info = None
        if args.heal:
            heal_started = time.time()
            heal_info = heal_phase(api, execution_id, args.heal_timeout_min * 60, prefix)
            heal_info["seconds"] = round(time.time() - heal_started, 1)
            log(f"{prefix} heal finished: {heal_info.get('healedCount')} healed / {len(heal_info.get('healRuns', []))} runs")
        result["metrics"] = collect_project_metrics(project_id, execution_id, plan, heal_info)
        result["ok"] = bool(execution_id) and exec_state.get("status") in ("completed", "failed")
    except Exception as error:
        result["error"] = str(error)
        log(f"{prefix} FAILED: {error}")
    result["wallSeconds"] = round(time.time() - started, 1)
    return result


def summarize(results: list[dict], out_dir: Path, workspace_name: str) -> None:
    total_cases = total_passed = total_failed = 0
    total_codegen = 0
    first_ok = final_ok = 0
    total_briefs = 0
    total_heal = total_healed = 0
    lines = [
        f"# 全量验收结果 — {workspace_name}",
        "",
        f"- 生成时间：{datetime.now().isoformat(timespec='seconds')}",
        "",
        "| 项目 | 用例 | 通过 | 失败 | 规划秒 | 执行秒 | 首验通过 | 脚本就绪 | 有效校验 | Brief | 修复成功/总数 |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for r in results:
        cases = r.get("metrics", {}).get("activeCases", r.get("plan", {}).get("cases", 0)) or 0
        cr = (r.get("metrics", {}).get("caseResults") or []) if r.get("metrics") else []
        passed = sum(x["count"] for x in cr if x["status"] == "passed")
        failed = sum(x["count"] for x in cr if x["status"] == "failed")
        cg = (r.get("metrics", {}).get("codegen") or {}) if r.get("metrics") else {}
        total_cases += cases
        total_passed += passed
        total_failed += failed
        gen = cg.get("generatedWithVerify", 0)
        total_codegen += gen
        first_ok += cg.get("firstVerifyOk", 0)
        final_ok += cg.get("finalOk", 0)
        briefs = r.get("metrics", {}).get("briefs", 0) if r.get("metrics") else 0
        total_briefs += briefs
        heal = r.get("metrics", {}).get("heal", {}) if r.get("metrics") else {}
        heal_runs = len(heal.get("healRuns", []))
        healed = heal.get("healedCount", 0)
        total_heal += heal_runs
        total_healed += healed
        validated = r.get("metrics", {}).get("scriptsValidated", 0) if r.get("metrics") else 0
        lines.append(
            f"| {r.get('id')} | {cases} | {passed} | {failed} | {r.get('planningSeconds', '-')} | "
            f"{r.get('executionSeconds', '-')} | {cg.get('firstVerifyOk', '-')}/{gen} | "
            f"{cg.get('finalOk', '-')}/{gen} | {validated} | {briefs} | "
            f"{healed}/{heal_runs}{'' if r.get('ok') else ' (ERR)'} |"
        )
    lines += [
        "",
        "## 汇总",
        "",
        f"- 项目数：{len(results)}（成功完成：{sum(1 for r in results if r.get('ok'))}）",
        f"- 用例总数：{total_cases}；通过 {total_passed} / 失败 {total_failed}；通过率 {(total_passed / total_cases * 100) if total_cases else 0:.1f}%",
        f"- 脚本首验通过：{first_ok}/{total_codegen}；脚本最终就绪：{final_ok}/{total_codegen}（{(final_ok / total_codegen * 100) if total_codegen else 0:.1f}%）",
        f"- Evidence Brief 数：{total_briefs}",
        f"- 修复成功：{total_healed}/{total_heal}",
    ]
    (out_dir / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    (out_dir / "summary.json").write_text(
        json.dumps(
            {
                "workspace": workspace_name,
                "generatedAt": datetime.now().isoformat(),
                "totals": {
                    "projects": len(results),
                    "okProjects": sum(1 for r in results if r.get("ok")),
                    "cases": total_cases,
                    "passed": total_passed,
                    "failed": total_failed,
                    "firstVerifyOk": first_ok,
                    "finalOk": final_ok,
                    "codegen": total_codegen,
                    "briefs": total_briefs,
                    "healRuns": total_heal,
                    "healed": total_healed,
                },
                "results": results,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    log(f"wrote results to {out_dir}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace", default=None)
    parser.add_argument("--projects", default="all", help="comma separated dataset ids, or all")
    parser.add_argument("--concurrency", type=int, default=3)
    parser.add_argument("--plan-timeout-min", type=int, default=25)
    parser.add_argument("--exec-timeout-min", type=int, default=35)
    parser.add_argument("--heal", action="store_true")
    parser.add_argument("--heal-timeout-min", type=int, default=15)
    parser.add_argument("--experiment-tag", default=None)
    parser.add_argument("--out-dir", default=None)
    args = parser.parse_args()

    dataset = json.loads((ROOT / "docs/test-datasets/web-projects.json").read_text(encoding="utf-8"))
    projects = dataset["projects"]
    if args.projects != "all":
        wanted = {item.strip() for item in args.projects.split(",") if item.strip()}
        projects = [p for p in projects if p["id"] in wanted or p.get("name") in wanted]
    workspace_name = args.workspace or f"验收-优化-全量{len(projects)}-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
    out_dir = Path(args.out_dir) if args.out_dir else ROOT / "docs/experiments" / workspace_name
    out_dir.mkdir(parents=True, exist_ok=True)
    workspace_id, api = setup_workspace(workspace_name)
    log(f"workspace {workspace_name} ({workspace_id}) with {len(projects)} projects, concurrency={args.concurrency}")

    results: list[dict] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        futures = {
            pool.submit(run_project, dataset_project, workspace_id, api, args): dataset_project
            for dataset_project in projects
        }
        for future in concurrent.futures.as_completed(futures):
            project = futures[future]
            try:
                res = future.result()
            except Exception as error:
                res = {"id": project["id"], "ok": False, "error": str(error)}
            results.append(res)
            (out_dir / "results.partial.json").write_text(
                json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
            )
    results.sort(key=lambda item: [p["id"] for p in projects].index(item["id"]) if item["id"] in [p["id"] for p in projects] else 999)
    (out_dir / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    summarize(results, out_dir, workspace_name)


if __name__ == "__main__":
    main()
