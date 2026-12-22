#!/usr/bin/env python3
"""Run the "让 Agent 看看" heal flow on every project's latest execution in a
workspace (parallel) and write heal-results.json into the acceptance dir."""

import argparse
import concurrent.futures
import hashlib
import json
import secrets
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_acceptance as ra  # noqa: E402


def heal_one(api, execution_id: str, timeout_s: int) -> dict:
    started = time.time()
    info = ra.heal_phase(api, execution_id, timeout_s, f"[heal:{execution_id[:8]}]")
    info["executionId"] = execution_id
    info["seconds"] = round(time.time() - started, 1)
    return info


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace", required=True)
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--timeout-min", type=int, default=14)
    parser.add_argument("--out", default=None)
    args = parser.parse_args()

    ws_id = ra.sql_one(
        f"select id from workspaces where name={ra.esc(args.workspace)} order by created_at desc limit 1"
    )
    if not ws_id:
        raise SystemExit(f"workspace not found: {args.workspace}")
    admin_id = ra.sql_one("select id from users where email='admin@rdev.tech' limit 1")
    token = "rnt_heal_" + secrets.token_hex(16)
    ra.sql(
        "insert into api_keys (workspace_id, user_id, name, prefix, key_hash) values ("
        f"{ra.esc(ws_id)}, {ra.esc(admin_id)}, 'heal-all', {ra.esc(token[:12])}, "
        f"{ra.esc(hashlib.sha256(token.encode()).hexdigest())})"
    )
    api = ra.Api(token)
    rows = ra.sql(
        "select distinct on (p.id) p.name, e.id from projects p "
        "join executions e on e.project_id=p.id "
        f"where p.workspace_id={ra.esc(ws_id)} and e.run_source='plan_apply' "
        "and e.experiment_id is not null order by p.id, e.created_at desc"
    )
    targets = [(name, exec_id) for name, exec_id in rows]
    print(f"healing {len(targets)} executions in {args.workspace}", flush=True)
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        futures = {
            pool.submit(heal_one, api, exec_id, args.timeout_min * 60): (name, exec_id)
            for name, exec_id in targets
        }
        for future in concurrent.futures.as_completed(futures):
            name, exec_id = futures[future]
            try:
                info = future.result()
            except Exception as error:
                info = {"executionId": exec_id, "error": str(error)}
            info["project"] = name
            results.append(info)
            print(
                f"[{name}] healed={info.get('healedCount', 0)} runs={len(info.get('healRuns', []))} "
                f"sec={info.get('seconds', '-')} err={info.get('error', '')}",
                flush=True,
            )
    results.sort(key=lambda item: item.get("project") or "")
    out = Path(args.out) if args.out else None
    if out:
        out.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"wrote {out}")


if __name__ == "__main__":
    main()
