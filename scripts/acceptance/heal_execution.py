#!/usr/bin/env python3
"""Trigger the run-page "让 Agent 看看" heal flow for an execution and report.

Reuses run_acceptance helpers; creates a temporary API key for the workspace of
the target execution (so it works independently of the acceptance harness).
"""

import argparse
import hashlib
import json
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_acceptance as ra  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--workspace", required=True)
    parser.add_argument("--execution-id", default=None)
    parser.add_argument("--timeout-min", type=int, default=20)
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
        f"{ra.esc(ws_id)}, {ra.esc(admin_id)}, 'heal-helper', {ra.esc(token[:12])}, "
        f"{ra.esc(hashlib.sha256(token.encode()).hexdigest())})"
    )
    api = ra.Api(token)
    execution_id = args.execution_id
    if not execution_id:
        execution_id = ra.sql_one(
            "select e.id from executions e join projects p on p.id=e.project_id "
            f"where p.workspace_id={ra.esc(ws_id)} order by e.created_at desc limit 1"
        )
    if not execution_id:
        raise SystemExit("no execution found")
    print(f"healing execution {execution_id} ...")
    info = ra.heal_phase(api, execution_id, args.timeout_min * 60, "[heal]")
    print(json.dumps(info, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
