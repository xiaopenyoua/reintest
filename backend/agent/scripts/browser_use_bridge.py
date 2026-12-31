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


def install_extra_chrome_args() -> None:
    """Append REINTEST_BU_CHROME_ARGS to browser-use's Chromium flags.

    browser-use 1.0 no longer accepts a custom `args` list; injecting the
    extra flags keeps a shared session Chromium (many tabs) inside a tighter
    memory budget on small machines.
    """
    extra = os.environ.get("REINTEST_BU_CHROME_ARGS", "").strip()
    if not extra:
        return
    try:
        import shlex
        from browser_use.browser import local as bu_local  # type: ignore

        original = bu_local.chrome_args
        extra_args = shlex.split(extra)

        def chrome_args_with_extra(*args: Any, **kwargs: Any) -> list[str]:
            base = list(original(*args, **kwargs))
            if base and base[-1] == "about:blank":
                return [*base[:-1], *extra_args, base[-1]]
            return [*base, *extra_args]

        bu_local.chrome_args = chrome_args_with_extra  # type: ignore[assignment]
    except Exception as exc:  # pragma: no cover - best effort
        print(f"[bridge] chrome args override skipped: {exc}", file=sys.stderr)


install_extra_chrome_args()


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

    # Every browserKey of a session shares this one Chromium: each key owns a
    # tab, and the tab is made current before a command runs. That turns a
    # run's "one Chromium + Python worker + harness daemon per agent thread"
    # into one stack for the whole session.
    tabs: dict[str, str] = {}
    active_tab: str | None = None
    TAB_COMMANDS = ("evaluate", "cdp", "click", "type", "press", "scroll", "screenshot")

    async def ensure_tab(tab_key: str, req_timeout: float, slot: str) -> str:
        tab_id = tabs.get(tab_key)
        if tab_id:
            return tab_id
        value = await run_cell(
            repl,
            "_res = new_tab('about:blank')",
            max(req_timeout, 20.0),
            results_dir / f"tab-{slot}.json",
        )
        if isinstance(value, dict):
            tab_id = str(value.get("targetId") or value.get("target_id") or value.get("id") or "") or None
        elif isinstance(value, str):
            tab_id = value
        if not tab_id:
            raise RuntimeError(f"new_tab returned no target id: {value!r}")
        tabs[tab_key] = tab_id
        return tab_id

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
            browser_key = str(request.get("bkey") or "")
            prefix = ""
            try:
                if cmd in TAB_COMMANDS:
                    tab_id = await ensure_tab(browser_key, timeout, str(req_id))
                    if tab_id != active_tab:
                        prefix = f"switch_tab({json.dumps(tab_id)})\n"
                        active_tab = tab_id
                if cmd == "evaluate":
                    expr = str(request.get("expr") or "")
                    code = (
                        f"_expr = _b64.b64decode({json.dumps(b64(expr))}).decode('utf-8')\n"
                        "_res = js(_expr)"
                    )
                    value = await run_cell(repl, prefix + code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "cdp":
                    method = str(request.get("method") or "")
                    params = request.get("params") or {}
                    code = (
                        f"_method = _b64.b64decode({json.dumps(b64(method))}).decode('utf-8')\n"
                        f"_params = _json.loads(_b64.b64decode({json.dumps(b64(json.dumps(params)))}).decode('utf-8'))\n"
                        "_res = cdp(_method, **_params)"
                    )
                    value = await run_cell(repl, prefix + code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "click":
                    x = float(request.get("x") or 0)
                    y = float(request.get("y") or 0)
                    button = str(request.get("button") or "left")
                    clicks = int(request.get("clicks") or 1)
                    code = (
                        f"_res = click_at_xy({x}, {y}, button={json.dumps(button)}, clicks={clicks})"
                    )
                    value = await run_cell(repl, prefix + code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "type":
                    text = str(request.get("text") or "")
                    code = (
                        f"_text = _b64.b64decode({json.dumps(b64(text))}).decode('utf-8')\n"
                        "_res = type_text(_text)"
                    )
                    value = await run_cell(repl, prefix + code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "press":
                    key_name = str(request.get("key") or "")
                    code = (
                        f"_key = _b64.b64decode({json.dumps(b64(key_name))}).decode('utf-8')\n"
                        "_res = press_key(_key)"
                    )
                    value = await run_cell(repl, prefix + code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "scroll":
                    x = float(request.get("x") or 0)
                    y = float(request.get("y") or 0)
                    dy = float(request.get("dy") or 0)
                    code = (
                        f"_res = scroll({x}, {y}, dy={dy})"
                    )
                    value = await run_cell(repl, prefix + code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "screenshot":
                    quality = int(request.get("quality") or 72)
                    code = (
                        f"_shot = cdp('Page.captureScreenshot', format='jpeg', quality={quality}, fromSurface=True, captureBeyondViewport=False)\n"
                        "_res = {'data': _shot.get('data', '') if isinstance(_shot, dict) else ''}"
                    )
                    value = await run_cell(repl, prefix + code, timeout, results_dir / f"r{req_id}.json")
                    emit({"id": req_id, "ok": True, "result": {"value": value}})
                elif cmd == "close_tab":
                    tab_id = tabs.pop(browser_key, None)
                    if tab_id:
                        try:
                            await run_cell(
                                repl,
                                f"_res = cdp('Target.closeTarget', targetId={json.dumps(tab_id)})",
                                10.0,
                                results_dir / f"ct-{req_id}.json",
                            )
                        except Exception:
                            pass
                        if active_tab == tab_id:
                            active_tab = None
                    emit({"id": req_id, "ok": True, "result": {"closed": True}})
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
