"""Browser Use 1.0 exploration bridge for the Reintest test-generation browser tool.

Reads newline-delimited JSON commands from stdin and drives a real Chromium
through browser-use's Browser + persistent Python Repl helpers (js/cdp/
click_at_xy/type_text/press_key/scroll). Responses are newline-delimited JSON
on the original stdout fd; all library output is redirected to stderr.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

_EVENT_FD = os.dup(1)
os.dup2(2, 1)
_event_stream = os.fdopen(_EVENT_FD, "w", encoding="utf-8", buffering=1)
sys.stdout = sys.stderr
os.environ.setdefault("ANONYMIZED_TELEMETRY", "false")

for _logger_name in ("browser_use", "bubus", "browser_harness", "httpx2", "pydantic_ai"):
    logging.getLogger(_logger_name).setLevel(logging.ERROR)

from browser_use import Browser  # noqa: E402
from browser_use.repl import Repl  # noqa: E402

MARKER = "__REINTEST_BU_RESULT__"


def emit(payload: dict[str, Any]) -> None:
    try:
        _event_stream.write(json.dumps(payload, ensure_ascii=False, default=str) + "\n")
        _event_stream.flush()
    except Exception:
        pass


def b64(value: str) -> str:
    return base64.b64encode(value.encode("utf-8")).decode("ascii")


def is_dialog_error(message: str) -> bool:
    return "JavaScript" in message and "is open" in message and "frozen until it is handled" in message


def dialog_accept_value(message: str) -> bool:
    lower = message.lower()
    if "beforeunload" in lower:
        return True
    if "prompt" in lower:
        return False
    return True


async def handle_open_dialog(repl: Repl, message: str) -> None:
    accept = dialog_accept_value(message)
    code = f"cdp('Page.handleJavaScriptDialog', accept={accept!r})"
    result = await repl.call("exec", code, 10)
    if result.get("error"):
        # The dialog may already have been dismissed by the browser; do not mask
        # the original action retry, but keep the error visible in stderr.
        print(f"[bridge] dialog recovery warning: {result.get('error_message') or result.get('error')}", file=sys.stderr)


async def run_cell(repl: Repl, code: str, timeout: float, result_path: Path) -> Any:
    result_path.parent.mkdir(parents=True, exist_ok=True)
    result_path.write_text("", encoding="utf-8")
    full_code = (
        "import base64 as _b64, json as _json\n"
        + code
        + "\n_rh = open("
        + json.dumps(str(result_path))
        + ", 'w', encoding='utf-8')\n_rh.write(_json.dumps({'value': _res}, ensure_ascii=False, default=str))\n_rh.close()"
    )
    result = await repl.call("exec", full_code, timeout)
    if result.get("error"):
        message = str(result.get("error_message") or result.get("error"))
        if is_dialog_error(message):
            await handle_open_dialog(repl, message)
            result_path.write_text("", encoding="utf-8")
            result = await repl.call("exec", full_code, timeout)
            if result.get("error"):
                message = str(result.get("error_message") or result.get("error"))
                raise RuntimeError(message)
        else:
            raise RuntimeError(message)
    raw = result_path.read_text(encoding="utf-8").strip()
    if not raw:
        return None
    return json.loads(raw).get("value")


async def main() -> None:
    workdir = Path(os.environ.get("REINTEST_BU_WORKDIR") or tempfile.mkdtemp(prefix="reintest-bu-"))
    workdir.mkdir(parents=True, exist_ok=True)
    results_dir = workdir / ".reintest-results"
    results_dir.mkdir(parents=True, exist_ok=True)
    browser = Browser("chromium", headless=True, keep_alive=True)
    env = await browser.start()
    repl = Repl(workspace=workdir, env=env, mode="default", reattach=browser.start)
    await repl.start()
    emit({"ready": True})

    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader()
    protocol = asyncio.StreamReaderProtocol(reader)
    await loop.connect_read_pipe(lambda: protocol, sys.stdin)

    try:
        while True:
            raw = await reader.readline()
            if not raw:
                break
            line = raw.decode("utf-8", "replace").strip()
            if not line:
                continue
            try:
                request = json.loads(line)
            except Exception as exc:
                emit({"id": None, "ok": False, "error": f"invalid_json: {exc}"})
                continue
            req_id = request.get("id")
            cmd = str(request.get("cmd") or "")
            timeout = float(request.get("timeoutMs") or 60_000) / 1000.0
            try:
                if cmd == "evaluate":
                    expr = str(request.get("expr") or "")
                    code = (
                        f"_expr = _b64.b64decode({json.dumps(b64(expr))}).decode('utf-8')\n"
                        "_res = js(_expr)"
                    )
                    value = await run_cell(repl, code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "cdp":
                    method = str(request.get("method") or "")
                    params = request.get("params") or {}
                    code = (
                        f"_method = _b64.b64decode({json.dumps(b64(method))}).decode('utf-8')\n"
                        f"_params = _json.loads(_b64.b64decode({json.dumps(b64(json.dumps(params)))}).decode('utf-8'))\n"
                        "_res = cdp(_method, **_params)"
                    )
                    value = await run_cell(repl, code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "click":
                    x = float(request.get("x") or 0)
                    y = float(request.get("y") or 0)
                    button = str(request.get("button") or "left")
                    clicks = int(request.get("clicks") or 1)
                    code = (
                        f"_res = click_at_xy({x}, {y}, button={json.dumps(button)}, clicks={clicks})"
                    )
                    value = await run_cell(repl, code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "type":
                    text = str(request.get("text") or "")
                    code = (
                        f"_text = _b64.b64decode({json.dumps(b64(text))}).decode('utf-8')\n"
                        "_res = type_text(_text)"
                    )
                    value = await run_cell(repl, code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "press":
                    key = str(request.get("key") or "")
                    code = (
                        f"_key = _b64.b64decode({json.dumps(b64(key))}).decode('utf-8')\n"
                        "_res = press_key(_key)"
                    )
                    value = await run_cell(repl, code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "scroll":
                    x = float(request.get("x") or 0)
                    y = float(request.get("y") or 0)
                    dy = float(request.get("dy") or 0)
                    code = (
                        f"_res = scroll({x}, {y}, dy={dy})"
                    )
                    value = await run_cell(repl, code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "screenshot":
                    quality = int(request.get("quality") or 72)
                    code = (
                        f"_shot = cdp('Page.captureScreenshot', format='jpeg', quality={quality}, fromSurface=True, captureBeyondViewport=False)\n"
                        "_res = {'data': _shot.get('data', '') if isinstance(_shot, dict) else ''}"
                    )
                    value = await run_cell(repl, code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "ping":
                    emit({"id": req_id, "ok": True, "result": {"pong": True}})
                elif cmd == "close":
                    emit({"id": req_id, "ok": True, "result": {"closed": True}})
                    break
                else:
                    emit({"id": req_id, "ok": False, "error": f"unknown command: {cmd}"})
            except Exception as exc:
                emit({"id": req_id, "ok": False, "error": f"{type(exc).__name__}: {exc}"})
    finally:
        try:
            await repl.close()
        except Exception:
            pass
        try:
            await browser.stop()
        except Exception:
            pass


if __name__ == "__main__":
    asyncio.run(main())
