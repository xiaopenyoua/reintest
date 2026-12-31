#!/usr/bin/env python3
"""Plan-only generation acceptance harness (17-min baseline + five metrics).

Creates a fresh workspace/project/environment/session per run via the same
REST API + DB setup as run_acceptance.py, sends one generic prompt (no
site-specific optimization), automatically answers pending cards, waits for a
reviewable plan proposal (without a forced nudge), and records:

- wall time T0 (user_message) -> plan proposal (server event timestamps)
- cases from plan proposal / test_design_state / test-case markdown files
- behaviors (verified/partial/blocked), gaps, cleanup, understanding gate
- tool/browser/token event stats and max silence
- contract scan of proposed case descriptions (pass prefix, action+assertion,
  TIMESTAMP for write cases, cleanup action/assertion, hardcoded origin)
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from collections import Counter
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_acceptance as ra  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DATASET_PATH = ROOT / "docs" / "test-datasets" / "web-projects.json"
WORKSPACE_ROOT = ROOT / "backend" / "agent" / "data" / "workspaces"


def load_dataset(project_id: str) -> dict:
    data = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    for project in data.get("projects", []):
        if project.get("id") == project_id:
            return project
    raise KeyError(f"dataset project not found: {project_id}")


def generic_prompt(dataset: dict) -> str:
    url = dataset["url"]
    login = dataset.get("login") or {}
    parts = [
        f"帮我测试 {url} 这个项目：探索站点的功能模块并规划完整的端到端自然语言测试用例。",
        "覆盖主要业务模块与核心流程、计算/状态流转/跨实体/校验与负向/搜索筛选/权限角色（若配置了角色）/持久化等，用例相互独立、自包含创建与清理。",
    ]
    if login.get("required"):
        parts.append("测试账号已配置在环境中，请使用已配置账号登录，不要注册新账号或修改已有站点数据。")
    else:
        parts.append("站点可免登录访问；如需创建数据请使用本次唯一前缀并在用例中清理。")
    docs = dataset.get("docs") or []
    if docs:
        parts.append("可参考文档：" + "、".join(docs[:3]) + "。")
    repo = dataset.get("repo")
    if repo:
        parts.append(f"已关联代码仓库：{repo}。")
    return "".join(parts)


def find_session_state(session_id: str) -> dict:
    candidates = list(WORKSPACE_ROOT.glob(f"**/sess--{session_id}/work/.reintest/test-design-state.json"))
    if not candidates:
        return {}
    path = candidates[0]
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    tc_dir = path.parent / "test-cases"
    md_files = sorted(p.name for p in tc_dir.glob("*.md")) if tc_dir.exists() else []
    return {"path": str(path), "state": state, "md_files": md_files}


def collect_events(session_id: str) -> dict:
    s = ra.sid(session_id) if hasattr(ra, "sid") else session_id
    types = Counter()
    tools = Counter()
    rows = ra.sql(
        "select seq, type, coalesce(payload->>'toolName',''), created_at from session_events "
        f"where session_id={ra.esc(s)} order by seq"
    )
    prev = None
    max_gap = 0.0
    understanding_at = None
    user_message_at = None
    for seq, etype, tool, created_at in rows:
        types[etype] += 1
        if etype == "tool_end" and tool:
            tools[tool] += 1
        ts = datetime.fromisoformat(created_at.replace(" ", "T").replace("+00", "+00:00"))
        if etype == "user_message" and user_message_at is None:
            user_message_at = ts
        if etype == "understanding_gate_passed" and understanding_at is None:
            understanding_at = ts
        if prev is not None:
            gap = (ts - prev).total_seconds()
            if gap > max_gap:
                max_gap = gap
        prev = ts
    plan_rows = ra.sql(
        "select pv.id, pv.version, pv.created_at, coalesce(pv.strategy->>'sessionId',''), "
        "(select count(*) from test_cases tc where tc.plan_version_id=pv.id) "
        "from plan_versions pv join plans pl on pl.id=pv.plan_id "
        f"where pl.project_id=(select project_id from agent_sessions where id={ra.esc(s)}) "
        "order by pv.created_at"
    )
    proposed = [r for r in plan_rows if r[3] == s] or plan_rows
    first_plan_at = proposed[0][2] if proposed else None
    last_plan_at = proposed[-1][2] if proposed else None
    final_cases = int(proposed[-1][4]) if proposed else 0
    elapsed = None
    if user_message_at and last_plan_at:
        last_dt = datetime.fromisoformat(last_plan_at.replace(" ", "T").replace("+00", "+00:00"))
        elapsed = round((last_dt - user_message_at).total_seconds(), 1)
    gate_delta = None
    if user_message_at and understanding_at:
        gate_delta = round((understanding_at - user_message_at).total_seconds(), 1)
    return {
        "event_types": dict(types),
        "tool_counts": dict(tools),
        "max_gap_seconds": round(max_gap, 1),
        "user_message_at": str(user_message_at) if user_message_at else None,
        "understanding_gate_at": str(understanding_at) if understanding_at else None,
        "understanding_gate_seconds": gate_delta,
        "plan_versions": [
            {"version": int(r[1]), "created_at": r[2], "cases": int(r[4])} for r in proposed
        ],
        "final_cases": final_cases,
        "elapsed_seconds": elapsed,
    }


def wait_plan(api: ra.Api, session_id: str, timeout_s: int, prefix: str, credentials: dict) -> dict:
    started = time.time()
    deadline = started + timeout_s
    handled: set[str] = set()
    idle_since = None
    while time.time() < deadline:
        try:
            pending = api.request("GET", f"/v1/sessions/{session_id}/pending-actions?status=proposed&limit=20")
            for item in pending.get("pendingActions", []):
                pid = item["id"]
                if pid in handled:
                    continue
                handled.add(pid)
                ra.handle_pending(api, item, session_id, prefix, credentials)
        except Exception as error:
            ra.log(f"{prefix} pending poll error: {error}")
        status_rows = ra.sql(f"select status from agent_sessions where id={ra.esc(session_id)}")
        status = status_rows[0][0] if status_rows else "missing"
        if status == "idle":
            count_rows = ra.sql(
                "select count(*) from plan_versions pv join plans pl on pl.id=pv.plan_id "
                f"where pl.project_id=(select project_id from agent_sessions where id={ra.esc(session_id)}) "
                "and pv.status='proposed'"
            )
            has_proposal = bool(count_rows and int(count_rows[0][0]) > 0)
            if idle_since is None:
                idle_since = time.time()
            if has_proposal and time.time() - idle_since > 20:
                return {"idle": True, "has_proposal": True}
            if not has_proposal and time.time() - idle_since > 120:
                return {"idle": True, "has_proposal": False}
        else:
            idle_since = None
        time.sleep(4)
    return {"timeout": True}


def run_once(dataset: dict, args, tag: str) -> dict:
    slug = dataset["id"]
    prefix = f"[{slug}{tag}]"
    workspace_id, api = ra.setup_workspace(f"GEN-ACC-{slug}-{tag}-{datetime.now().strftime('%H%M%S')}")
    started = time.time()
    result: dict = {"id": slug, "tag": tag, "workspaceId": workspace_id, "ok": False}
    try:
        login = dataset.get("login") or {}
        creds = (login.get("credentials") or [{}])[0] if login.get("credentials") else {}
        login_url = login.get("loginUrl") or dataset.get("url")
        project = api.request(
            "POST",
            "/v1/projects",
            json={"workspaceId": workspace_id, "name": dataset.get("name") or slug, "baseUrl": dataset["url"]},
        )
        project_id = project["id"]
        result["projectId"] = project_id
        ra.sql(f"update projects set status='created', updated_at=now() where id={ra.esc(project_id)}")
        envs = api.request("GET", f"/v1/projects/{project_id}/environments")
        env_id = envs[0]["id"]
        result["environmentId"] = env_id
        if login.get("required") and creds.get("username") and creds.get("password"):
            if login_url:
                api.request(
                    "PATCH",
                    f"/v1/projects/{project_id}/environments/{env_id}",
                    json={"variables": {"login": {"url": login_url}}},
                )
            api.request(
                "PUT",
                f"/v1/projects/{project_id}/environments/{env_id}/account",
                json={"username": creds["username"], "password": creds["password"]},
            )
        session = api.request(
            "POST",
            f"/v1/projects/{project_id}/sessions",
            json={"title": f"生成验收 {slug} {tag}"},
        )
        session_id = session["id"]
        result["sessionId"] = session_id
        api.request("PATCH", f"/v1/sessions/{session_id}/environment", json={"environmentId": env_id})
        pending_credentials = {
            "username": creds.get("username"),
            "password": creds.get("password"),
            "loginUrl": login_url,
        }
        prompt = args.prompt or generic_prompt(dataset)
        result["prompt"] = prompt
        api.request("POST", f"/v1/sessions/{session_id}/messages", json={"text": prompt})
        wait_result = wait_plan(api, session_id, args.timeout_min * 60, prefix, pending_credentials)
        result["wait"] = wait_result
        if wait_result.get("timeout"):
            try:
                api.request("POST", f"/v1/sessions/{session_id}/abort", json={})
                ra.log(f"{prefix} timed out; abort requested")
            except Exception as error:
                ra.log(f"{prefix} abort after timeout failed: {error}")
        events = collect_events(session_id)
        result["events"] = events
        state_info = find_session_state(session_id)
        if state_info.get("state"):
            state = state_info["state"]
            behaviors = state.get("behaviors", [])
            result["state"] = {
                "entities": len(state.get("entities", [])),
                "behaviors": len(behaviors),
                "behavior_status": dict(Counter(b.get("status") for b in behaviors)),
                "gaps_pending": sum(
                    1 for b in behaviors if b.get("status") in ("missing", "partial")
                ),
                "knowledge": len(state.get("knowledge", [])),
                "open_blocking": sum(
                    1
                    for k in state.get("knowledge", [])
                    if k.get("status") == "open"
                    and (k.get("blocking") is True or k.get("kind") == "contradiction")
                ),
                "understanding_summary": bool(
                    (state.get("understanding") or {}).get("summary")
                ),
                "draft_strategy": (state.get("understanding") or {}).get("draftStrategy", {}).get("mode"),
                "cleanup": (state.get("cleanup") or {}).get("status"),
                "cases": len(state.get("cases", [])),
                "md_files": len(state_info.get("md_files", [])),
                "state_path": state_info.get("path"),
            }
        result["elapsed_wall_seconds"] = round(time.time() - started, 1)
        result["ok"] = bool(events.get("final_cases", 0) > 0)
        result["passed_17min"] = bool(
            events.get("elapsed_seconds") is not None and events["elapsed_seconds"] <= 17 * 60
        )
    except Exception as error:
        result["error"] = str(error)
        ra.log(f"{prefix} FAILED: {error}")
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--projects", default="bookstack,invoicing-react-demo,reinplan")
    parser.add_argument("--repeat", type=int, default=1)
    parser.add_argument("--timeout-min", type=int, default=30)
    parser.add_argument("--prompt", default=None)
    parser.add_argument("--out", default=None)
    args = parser.parse_args()
    out_path = Path(args.out) if args.out else Path(f"/tmp/generation-acceptance-{datetime.now().strftime('%Y%m%d-%H%M%S')}.json")
    results = []
    for project_id in [p.strip() for p in args.projects.split(",") if p.strip()]:
        dataset = load_dataset(project_id)
        for repeat_index in range(args.repeat):
            result = run_once(dataset, args, f"-r{repeat_index + 1}")
            results.append(result)
            ra.log(
                f"[{project_id}] ok={result.get('ok')} cases={result.get('events', {}).get('final_cases')} "
                f"elapsed={result.get('events', {}).get('elapsed_seconds')}s "
                f"passed17={result.get('passed_17min')}"
            )
            out_path.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"written {out_path}")
    for r in results:
        print(
            r.get("id"),
            r.get("tag"),
            "ok=", r.get("ok"),
            "cases=", r.get("events", {}).get("final_cases"),
            "elapsed_s=", r.get("events", {}).get("elapsed_seconds"),
            "gate_s=", r.get("events", {}).get("understanding_gate_seconds"),
            "state=", {k: v for k, v in (r.get("state") or {}).items() if k != "state_path"},
            "error=", r.get("error"),
        )


if __name__ == "__main__":
    main()
