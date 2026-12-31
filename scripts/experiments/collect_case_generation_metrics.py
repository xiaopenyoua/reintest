#!/usr/bin/env python3
"""Collect objective metrics for test-case generation experiments.

Usage:
  python3 scripts/experiments/collect_case_generation_metrics.py \
    --manifest docs/experiments/case-generation-optimization/manifest.json \
    --out docs/experiments/case-generation-optimization/results.json \
    --markdown-out docs/experiments/case-generation-optimization/results.md

The script only reads Postgres (via psql) and session workspace artifacts; it
never mutates a session/project.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
PSQL = shutil.which("psql") or "/opt/homebrew/opt/libpq/bin/psql"
UUID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")
PASS_PREFIX = "通过标准（What counts as a pass）："
CLEANUP_RE = re.compile(r"(删除|Delete|Purge|归档|Archive|清理|移除|Remove)", re.I)


def load_env_file(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip('"').strip("'")
    return env


def db_url() -> str:
    env = load_env_file(ROOT / ".env")
    url = env.get("DATABASE_URL") or os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL not found in .env or environment")
    return url


def query_json(sql: str) -> Any:
    if not UUID_RE.match(sql) and "DROP " in sql.upper():
        raise ValueError("unexpected SQL")
    proc = subprocess.run(
        [PSQL, db_url(), "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", sql],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or "psql failed")
    out = proc.stdout.strip()
    if not out:
        return None
    return json.loads(out)


def sid(session_id: str) -> str:
    if not UUID_RE.match(session_id):
        raise ValueError(f"invalid session id: {session_id}")
    return session_id


def collect_db(session_id: str) -> dict[str, Any]:
    s = sid(session_id)
    session = query_json(
        f"""select json_build_object(
          'id', s.id, 'status', s.status, 'project_id', s.project_id,
          'title', s.title, 'created_at', s.created_at, 'updated_at', s.updated_at,
          'last_seq', s.last_seq, 'stop_reason', s.stop_reason
        ) from agent_sessions s where s.id = '{s}'"""
    )
    if not session:
        return {"session": None}
    events = query_json(
        f"""select json_build_object(
          'event_count', count(*),
          'tool_start', count(*) filter (where type = 'tool_start'),
          'tool_end', count(*) filter (where type = 'tool_end'),
          'browser_steps', count(*) filter (where type = 'browser_step'),
          'messages', count(*) filter (where type = 'message'),
          'agent_runs', count(*) filter (where type = 'agent_run_started'),
          'plan_proposals', count(*) filter (where type = 'plan_proposal'),
          'skill_loaded', count(*) filter (where type = 'skill_loaded'),
          'run_finished', count(*) filter (where type = 'run_finished')
        ) from session_events where session_id = '{s}'"""
    ) or {}
    gaps = query_json(
        f"""select json_build_object(
          'max_gap_sec', coalesce(max(extract(epoch from gap)), 0),
          'long_gap_count', count(*) filter (where gap > interval '60 seconds'),
          'long_gap_sec', coalesce(sum(extract(epoch from gap)) filter (where gap > interval '60 seconds'), 0)
        ) from (
          select created_at - lag(created_at) over (order by seq) as gap
          from session_events where session_id = '{s}'
        ) t"""
    ) or {}
    tokens = query_json(
        f"""select json_build_object(
          'llm_messages', count(*),
          'input_tokens', coalesce(sum((payload->'message'->'usage'->>'input')::bigint), 0),
          'output_tokens', coalesce(sum((payload->'message'->'usage'->>'output')::bigint), 0),
          'cache_read_tokens', coalesce(sum((payload->'message'->'usage'->>'cacheRead')::bigint), 0),
          'reasoning_tokens', coalesce(sum((payload->'message'->'usage'->>'reasoning')::bigint), 0)
        ) from session_events
        where session_id = '{s}' and type = 'message'
          and payload->'message'->'usage' is not null"""
    ) or {}
    tool_counts = query_json(
        f"""select coalesce(json_object_agg(tool, cnt), '{{}}'::json) from (
          select coalesce(payload->>'toolName', 'unknown') tool, count(*) cnt
          from session_events
          where session_id = '{s}' and type = 'tool_start'
          group by 1 order by cnt desc
        ) t"""
    ) or {}
    phase_times = query_json(
        f"""select json_build_object(
          'first_event', min(created_at),
          'last_event', max(created_at),
          'first_inventory', min(created_at) filter (where type = 'tool_start' and payload->>'toolName' = 'record_inventory'),
          'first_behavior', min(created_at) filter (where type = 'tool_start' and payload->>'toolName' = 'record_behaviors'),
          'last_behavior', max(created_at) filter (where type = 'tool_start' and payload->>'toolName' = 'record_behaviors'),
          'first_cleanup', min(created_at) filter (where type = 'tool_start' and payload->>'toolName' = 'record_cleanup'),
          'last_cleanup', max(created_at) filter (where type = 'tool_start' and payload->>'toolName' = 'record_cleanup'),
          'first_cases', min(created_at) filter (where type = 'tool_start' and payload->>'toolName' in ('create_test_cases','update_test_cases')),
          'last_cases', max(created_at) filter (where type = 'tool_start' and payload->>'toolName' in ('create_test_cases','update_test_cases')),
          'first_plan_proposal', min(created_at) filter (where type = 'plan_proposal'),
          'last_plan_proposal', max(created_at) filter (where type = 'plan_proposal'),
          'last_run_finished', max(created_at) filter (where type = 'run_finished')
        ) from session_events where session_id = '{s}'"""
    ) or {}
    plan = query_json(
        f"""select json_build_object(
          'active_version', p.active_version,
          'versions', (
            select coalesce(json_agg(json_build_object(
              'version', pv.version, 'status', pv.status,
              'cases', (select count(*) from test_cases tc where tc.plan_version_id = pv.id),
              'created_at', pv.created_at
            ) order by pv.version), '[]'::json)
            from plan_versions pv where pv.plan_id = p.id
          ),
          'test_cases', (select count(*) from test_cases tc join plan_versions pv on pv.id = tc.plan_version_id where pv.plan_id = p.id)
        ) from plans p where p.project_id = '{session['project_id']}'"""
    ) or {}
    return {
        "session": session,
        "events": events,
        "gaps": gaps,
        "tokens": tokens,
        "tool_counts": tool_counts,
        "phase_times": phase_times,
        "plan": plan,
    }


def collect_workspace(session_id: str, workspace_root: Path) -> dict[str, Any]:
    # Current layout: workspaces/<wid>/<pid>/.codex/workspace/sessions/
    # sess--<sid>/work/.reintest ; legacy layout: workspaces/<sid>/.reintest.
    candidates = [
        workspace_root / session_id / ".reintest",
        *workspace_root.glob(f"**/sess--{session_id}/work/.reintest"),
        *workspace_root.glob(f"**/sess--{session_id}/.reintest"),
    ]
    base = next((path for path in candidates if path.exists()), candidates[0])
    result: dict[str, Any] = {}
    state_path = base / "test-design-state.json"
    if state_path.exists():
        try:
            state = json.loads(state_path.read_text(encoding="utf-8"))
        except Exception:
            state = {}
        entities = state.get("entities", [])
        behaviors = state.get("behaviors", [])
        cases = state.get("cases", [])
        cleanup = state.get("cleanup", {})
        bstatus = Counter(b.get("status") for b in behaviors)
        kinds = Counter(b.get("kind") for b in behaviors if b.get("status") == "verified")
        by_ent = defaultdict(lambda: {"verified": 0, "total": 0})
        for b in behaviors:
            ent = b.get("entity", "?")
            by_ent[ent]["total"] += 1
            if b.get("status") == "verified":
                by_ent[ent]["verified"] += 1
        behavior_ids = {b.get("id") for b in behaviors}
        verified_ids = {b.get("id") for b in behaviors if b.get("status") == "verified"}
        referenced: set[str] = set()
        invalid_refs = 0
        for c in cases:
            for ref in c.get("behaviorRefs") or []:
                referenced.add(ref)
                if ref not in behavior_ids:
                    invalid_refs += 1
        result["state"] = {
            "entities": len(entities),
            "core_entities": sum(1 for e in entities if e.get("priority") == "core"),
            "secondary_entities": sum(1 for e in entities if e.get("priority") != "core"),
            "entities_with_skip_reason": sum(1 for e in entities if e.get("skipReason")),
            "behaviors": len(behaviors),
            "behavior_status_counts": dict(bstatus),
            "verified_behaviors": bstatus.get("verified", 0),
            "verified_behavior_kinds": len(kinds),
            "verified_kind_counts": dict(kinds),
            "behaviors_by_entity": dict(by_ent),
            "cases": len(cases),
            "uncovered_verified_behaviors": sorted(verified_ids - referenced),
            "invalid_behavior_refs": invalid_refs,
            "behaviors_per_case": round(len(behaviors) / len(cases), 2) if cases else 0,
            "verified_behaviors_per_case": round(bstatus.get("verified", 0) / len(cases), 2) if cases else 0,
            "cleanup_status": cleanup.get("status"),
            "cleanup_records": len(cleanup.get("records", [])),
            "cleanup_checks": len(cleanup.get("checks", [])),
            "base_url": (state.get("goal") or {}).get("baseUrl"),
        }
    else:
        result["state"] = None

    # Case artifacts contract scan
    case_dir = base / "test-cases"
    files = sorted(case_dir.glob("*.md")) if case_dir.exists() else []
    contract = Counter()
    file_titles: list[str] = []
    base_url = (result.get("state") or {}).get("base_url") or ""
    base_origin = ""
    if base_url:
        m = re.match(r"^(https?://[^/]+)", base_url)
        if m:
            base_origin = m.group(1)
    for f in files:
        raw = f.read_text(encoding="utf-8", errors="replace")
        contract["files"] += 1
        if PASS_PREFIX in raw:
            contract["pass_criterion_ok"] += 1
        if re.search(r"\[action\]", raw) and re.search(r"\[assertion\]", raw):
            contract["action_assertion_ok"] += 1
        if "TIMESTAMP" in raw:
            contract["timestamp_prefix"] += 1
        if CLEANUP_RE.search(raw):
            contract["cleanup_mentioned"] += 1
        if base_origin and base_origin in raw:
            contract["hardcoded_base_url"] += 1
        if re.search(r"运行时确认|待确认|若出现|如果有", raw):
            contract["placeholder_or_branch"] += 1
    result["contract"] = dict(contract)
    return result


def collect_arm(arm: dict[str, Any], workspace_root: Path) -> dict[str, Any]:
    out = {"id": arm["id"], "dataset": arm["dataset"], "scheme": arm["scheme"], "status": arm.get("status", "completed")}
    if arm.get("notes"):
        out["notes"] = arm["notes"]
    if not arm.get("session_id"):
        return out
    try:
        db = collect_db(arm["session_id"])
        ws = collect_workspace(arm["session_id"], workspace_root)
        out.update(db)
        out.update(ws)
        out["metrics"] = derive_metrics(out)
    except Exception as e:
        out["error"] = f"{type(e).__name__}: {e}"
    return out


def parse_ts(v: Any) -> datetime | None:
    if not v:
        return None
    try:
        s = str(v).replace("Z", "+00:00")
        return datetime.fromisoformat(s)
    except Exception:
        return None


def derive_metrics(a: dict[str, Any]) -> dict[str, Any]:
    session = a.get("session") or {}
    state = a.get("state") or {}
    plan = a.get("plan") or {}
    events = a.get("events") or {}
    tokens = a.get("tokens") or {}
    gaps = a.get("gaps") or {}
    start = parse_ts(session.get("created_at"))
    end = parse_ts(session.get("updated_at"))
    elapsed_min = round((end - start).total_seconds() / 60, 1) if start and end else None
    cases = state.get("cases") or 0
    latest_plan_cases = 0
    versions = plan.get("versions") or []
    if versions:
        latest_plan_cases = versions[-1].get("cases") or 0
    phase_times = a.get("phase_times") or {}
    def minutes(t1: Any, t2: Any) -> float | None:
        d1, d2 = parse_ts(t1), parse_ts(t2)
        if not d1 or not d2:
            return None
        return round((d2 - d1).total_seconds() / 60, 1)

    phase_min = {
        "to_inventory": minutes(session.get("created_at"), phase_times.get("first_inventory")),
        "inventory": minutes(phase_times.get("first_inventory"), phase_times.get("first_behavior")),
        "probing_cleanup": minutes(phase_times.get("first_behavior"), phase_times.get("last_cleanup")),
        "to_first_cases": minutes(session.get("created_at"), phase_times.get("first_cases")),
        "drafting": minutes(phase_times.get("first_cases"), phase_times.get("last_cases")),
        "review_finalize": minutes(phase_times.get("last_cases"), phase_times.get("last_event")),
    }
    return {
        "elapsed_min": elapsed_min,
        "phase_min": phase_min,
        "state_cases": cases,
        "latest_plan_cases": latest_plan_cases,
        "cases_per_hour": round(cases * 60 / elapsed_min, 1) if elapsed_min and cases else None,
        "behaviors_per_hour": round((state.get("behaviors") or 0) * 60 / elapsed_min, 1) if elapsed_min and state.get("behaviors") else None,
        "llm_calls": tokens.get("llm_messages"),
        "browser_steps": events.get("browser_steps"),
        "tool_starts": events.get("tool_start"),
        "max_silence_min": round((gaps.get("max_gap_sec") or 0) / 60, 1),
        "long_silence_total_min": round((gaps.get("long_gap_sec") or 0) / 60, 1),
        "cache_read_ratio": round((tokens.get("cache_read_tokens") or 0) / max(1, (tokens.get("input_tokens") or 0) + (tokens.get("cache_read_tokens") or 0)), 3),
    }


def md_table(rows: list[dict[str, Any]]) -> str:
    headers = ["id", "dataset", "scheme", "state", "cases", "behaviors", "verified", "uncovered", "invalid", "cleanup", "min", "cases/h", "LLM", "cacheRatio", "browser", "maxSilenceMin"]
    lines = ["| " + " | ".join(headers) + " |", "|" + "---|" * len(headers)]
    for r in rows:
        s = r.get("state") or {}
        m = r.get("metrics") or {}
        lines.append("| " + " | ".join(str(x) for x in [
            r.get("id"), r.get("dataset"), r.get("scheme"), r.get("status"),
            m.get("state_cases", s.get("cases", "")), s.get("behaviors", ""), s.get("verified_behaviors", ""),
            len(s.get("uncovered_verified_behaviors", [])), s.get("invalid_behavior_refs", ""), s.get("cleanup_status", ""),
            m.get("elapsed_min", ""), m.get("cases_per_hour", ""), m.get("llm_calls", ""), m.get("cache_read_ratio", ""),
            m.get("browser_steps", ""), m.get("max_silence_min", ""),
        ]) + " |")
    return "\n".join(lines)


def md_phase_table(rows: list[dict[str, Any]]) -> str:
    headers = ["id", "dataset", "toInventory", "inventory", "probing+cleanup", "toFirstCases", "drafting", "review/finalize", "contractFiles", "passPrefix", "action+assertion", "TIMESTAMP", "hardcodedOrigin", "placeholder/branch"]
    lines = ["| " + " | ".join(headers) + " |", "|" + "---|" * len(headers)]
    for r in rows:
        m = r.get("metrics") or {}
        ph = m.get("phase_min") or {}
        c = r.get("contract") or {}
        lines.append("| " + " | ".join(str(x) for x in [
            r.get("id"), r.get("dataset"),
            ph.get("to_inventory", ""), ph.get("inventory", ""), ph.get("probing_cleanup", ""),
            ph.get("to_first_cases", ""), ph.get("drafting", ""), ph.get("review_finalize", ""),
            c.get("files", 0), c.get("pass_criterion_ok", 0), c.get("action_assertion_ok", 0),
            c.get("timestamp_prefix", 0), c.get("hardcoded_base_url", 0), c.get("placeholder_or_branch", 0),
        ]) + " |")
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--out")
    ap.add_argument("--markdown-out")
    ap.add_argument("--workspace-root", default=str(ROOT / "backend/agent/data/workspaces"))
    args = ap.parse_args()
    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    wr = Path(args.workspace_root)
    arms = []
    for arm in manifest.get("arms", []):
        if arm.get("status") == "planned":
            arms.append({"id": arm["id"], "dataset": arm["dataset"], "scheme": arm["scheme"], "status": "planned", "notes": arm.get("notes")})
        elif arm.get("runs"):
            for run in arm["runs"]:
                sub = dict(arm)
                sub.pop("runs", None)
                sub["id"] = f"{arm['id']}:{run.get('dataset', arm.get('dataset'))}"
                sub["dataset"] = run.get("dataset", arm.get("dataset"))
                sub["session_id"] = run["session_id"]
                sub["project_id"] = run.get("project_id")
                if run.get("status"):
                    sub["status"] = run["status"]
                if run.get("notes"):
                    sub["notes"] = run["notes"]
                arms.append(collect_arm(sub, wr))
        else:
            arms.append(collect_arm(arm, wr))
    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "manifest": str(args.manifest),
        "arms": arms,
    }
    if args.out:
        Path(args.out).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    if args.markdown_out:
        completed = [a for a in arms if a.get("session")]
        planned = [a for a in arms if a.get("status") == "planned"]
        parts = ["# Case-generation experiment metrics", "", f"Generated: {payload['generated_at']}", "", "## Completed arms", "", md_table(completed), "", "## Phase timing & contract scan (minutes)", "", md_phase_table(completed), ""]
        if planned:
            parts += ["## Planned arms", "", md_table(planned), ""]
        Path(args.markdown_out).write_text("\n".join(parts), encoding="utf-8")
    print(f"collected {len(arms)} arms")


if __name__ == "__main__":
    main()
