#!/usr/bin/env python3
"""Execute an agent-generated standalone Playwright script and emit NDJSON.

The saved generated script is never rewritten. A sibling instrumented copy is
produced at run time that injects per-step evidence capture (screenshot, HTML,
interactive element inventory) and video recording, so the Run map/replay is
populated for any generated async Playwright script.
"""
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path


def emit(payload):
    print(json.dumps(payload, ensure_ascii=False), flush=True)


ANCHOR_RE = re.compile(r"^\s*#\s*@@ts-step\s+(\{.*\})\s*$")
FINALLY_RE = re.compile(r"^\s*finally:\s*$")
FINAL_CALL_RE = re.compile(r"^\s*asyncio\.run\(")


INSTRUMENTED_PRELUDE = r'''
# --- reintest instrumentation (auto-generated; do not edit) ---
import json as _rt_json
import os as _rt_os
from pathlib import Path as _rt_Path

_REINTEST_MAX_ELEMENTS = 80
_REINTEST_SEQ = 0
_REINTEST_ELEMENT_JS = r"""
() => {
  const selector = 'a,button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[contenteditable="true"]';
  const nodes = Array.from(document.querySelectorAll(selector)).filter((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  });
  return nodes.slice(0, 80).map((el) => {
    const tag = (el.tagName || '').toLowerCase();
    const isInput = tag === 'input' || tag === 'textarea';
    const inner = isInput ? '' : String(el.innerText || '');
    const name = String(
      el.getAttribute('aria-label') || inner || el.getAttribute('placeholder') || el.getAttribute('title') || ''
    ).trim().replace(/\s+/g, ' ').slice(0, 120);
    return {
      tag: tag,
      role: el.getAttribute('role') || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      name: name,
      placeholder: el.getAttribute('placeholder') || '',
      id: el.id || '',
      testId: el.getAttribute('data-testid') || el.getAttribute('data-test-id') || '',
      type: el.getAttribute('type') || '',
      href: el.getAttribute('href') || ''
    };
  });
}
"""


async def __reintest_capture(page, index, desc):
    """Capture step-end evidence. Never raises into the test."""
    global _REINTEST_SEQ
    out_dir = _rt_os.environ.get("REINTEST_OUTPUT_DIR")
    if not out_dir or page is None:
        return
    _REINTEST_SEQ += 1
    seq = _REINTEST_SEQ
    try:
        base = _rt_Path(out_dir)
        base.mkdir(parents=True, exist_ok=True)
    except Exception:
        return
    screenshot_path = None
    html_path = None
    candidates = []
    page_url = None
    page_title = None
    try:
        await page.wait_for_load_state("domcontentloaded", timeout=3000)
    except Exception:
        pass
    try:
        # Let the first paint settle so the evidence card is not a blank shell.
        await page.wait_for_timeout(350)
    except Exception:
        pass
    try:
        shot = base / ("touch-%d-%d.jpg" % (int(index), seq))
        await page.screenshot(path=str(shot), type="jpeg", quality=70, full_page=False)
        screenshot_path = str(shot)
    except Exception:
        screenshot_path = None
    try:
        html_file = base / ("touch-%d-%d.html" % (int(index), seq))
        html_file.write_text(await page.content(), encoding="utf-8")
        html_path = str(html_file)
    except Exception:
        html_path = None
    try:
        page_url = page.url
        page_title = await page.title()
    except Exception:
        pass
    try:
        candidates = await page.evaluate(_REINTEST_ELEMENT_JS)
        if not isinstance(candidates, list):
            candidates = []
    except Exception:
        candidates = []
    try:
        print(_rt_json.dumps({
            "type": "touch",
            "seq": seq,
            "pageUrl": page_url,
            "pageTitle": page_title,
            "action": desc,
            "screenshotPath": screenshot_path,
            "elementMeta": {
                "stepIndex": index,
                "htmlPath": html_path,
                "candidates": candidates,
            },
        }, ensure_ascii=False), flush=True)
        print(_rt_json.dumps({
            "type": "step",
            "phase": "end",
            "stepIndex": int(index),
            "plannedType": "action",
            "description": str(desc or ""),
            "actualAction": str(desc or "脚本执行通过"),
            "status": "passed",
            "pageUrl": page_url,
            "pageTitle": page_title,
            "screenshotPath": screenshot_path,
            "htmlPath": html_path,
        }, ensure_ascii=False), flush=True)
    except Exception:
        return


# --- action-level cinematic evidence (click/fill/select/assert coordinates) ---
_RT_CURRENT_STEP = {"index": None, "desc": "", "type": ""}
_RT_ACTION_SHOTS = 0
_RT_ACTION_SHOT_LIMIT = int(_rt_os.environ.get("REINTEST_MAX_ACTION_SHOTS", "80") or "80")


def __reintest_set_step(index, desc="", step_type="action"):
    _RT_CURRENT_STEP["index"] = int(index) if isinstance(index, (int, float)) else None
    _RT_CURRENT_STEP["desc"] = str(desc or "")
    _RT_CURRENT_STEP["type"] = str(step_type or "action")


def _rt_clean_text(value, limit=90):
    return " ".join(str(value or "").split())[:limit]


def _rt_selector_label(selector):
    text = str(selector or "")
    try:
        # Make Playwright internal selectors readable for the UI caption.
        text = text.replace("internal:role=", "role=").replace("internal:text=", "text=")
        text = text.replace("internal:label=", "label=").replace("internal:testid=", "testid=")
        text = text.replace(" >> internal:has-text=", " has-text=")
    except Exception:
        pass
    return text[:220]


async def _rt_capture_action(impl_locator, action_type, status="running", extra=None, page_override=None):
    global _RT_ACTION_SHOTS
    try:
        out_dir = _rt_os.environ.get("REINTEST_OUTPUT_DIR")
        page = page_override
        if page is None and impl_locator is not None:
            page = getattr(impl_locator, "page", None)
        if page is None:
            return
        seq = _REINTEST_SEQ + 1
        globals()["_REINTEST_SEQ"] = seq
        box = None
        label = ""
        selector = ""
        if impl_locator is not None:
            selector = _rt_selector_label(getattr(impl_locator, "_selector", ""))
            try:
                await impl_locator.wait_for(state="visible", timeout=5000)
            except Exception:
                pass
            try:
                raw_box = await impl_locator.bounding_box(timeout=1500)
                if raw_box:
                    box = {
                        "x": round(float(raw_box.get("x", 0)), 1),
                        "y": round(float(raw_box.get("y", 0)), 1),
                        "width": round(float(raw_box.get("width", 0)), 1),
                        "height": round(float(raw_box.get("height", 0)), 1),
                    }
            except Exception:
                box = None
            try:
                aria = await impl_locator.get_attribute("aria-label", timeout=600)
                if aria:
                    label = _rt_clean_text(aria)
            except Exception:
                pass
            if not label:
                try:
                    text = await impl_locator.inner_text(timeout=600)
                    label = _rt_clean_text(text)
                except Exception:
                    pass
            if not label:
                try:
                    ph = await impl_locator.get_attribute("placeholder", timeout=600)
                    if ph:
                        label = _rt_clean_text(ph)
                except Exception:
                    pass
        shot_path = None
        if out_dir and _RT_ACTION_SHOTS < _RT_ACTION_SHOT_LIMIT:
            try:
                base = _rt_Path(out_dir)
                base.mkdir(parents=True, exist_ok=True)
                shot = base / ("action-%03d.jpg" % seq)
                await page.screenshot(path=str(shot), type="jpeg", quality=68)
                shot_path = str(shot)
                _RT_ACTION_SHOTS += 1
            except Exception:
                shot_path = None
        page_url = None
        page_title = None
        viewport = None
        try:
            page_url = page.url
        except Exception:
            pass
        try:
            page_title = await page.title()
        except Exception:
            pass
        try:
            size = page.viewport_size
            if size:
                viewport = {"width": size.get("width"), "height": size.get("height")}
        except Exception:
            viewport = None
        if not viewport:
            try:
                viewport = await page.evaluate(
                    "() => ({width: window.innerWidth, height: window.innerHeight})"
                )
            except Exception:
                viewport = None
        display = action_type
        if label:
            display = "%s '%s'" % (action_type, label)
        elif selector:
            display = "%s %s" % (action_type, selector[:80])
        meta = {
            "stepIndex": _RT_CURRENT_STEP.get("index"),
            "stepDescription": _RT_CURRENT_STEP.get("desc"),
            "stepType": _RT_CURRENT_STEP.get("type"),
            "actionType": action_type,
            "status": status,
            "locator": selector,
            "label": label or None,
            "box": box,
            "viewport": viewport,
            "phase": "run",
        }
        if isinstance(extra, dict):
            meta.update(extra)
        print(_rt_json.dumps({
            "type": "touch",
            "seq": seq,
            "pageUrl": page_url,
            "pageTitle": page_title,
            "action": display,
            "screenshotPath": shot_path,
            "elementMeta": meta,
        }, ensure_ascii=False), flush=True)
    except Exception:
        return


def _rt_install_action_hooks():
    try:
        import playwright.async_api as _rt_api
    except Exception:
        return
    try:
        locator_cls = getattr(_rt_api, "Locator", None)
        if locator_cls is not None:
            for method_name, action_name in (
                ("click", "click"),
                ("dblclick", "double_click"),
                ("fill", "fill"),
                ("type", "type"),
                ("press", "press"),
                ("select_option", "select"),
                ("check", "check"),
                ("uncheck", "uncheck"),
                ("set_input_files", "upload"),
            ):
                original = getattr(locator_cls, method_name, None)
                if original is None:
                    continue

                def make_locator_hook(orig, action):
                    async def hook(self, *args, **kwargs):
                        try:
                            await _rt_capture_action(
                                getattr(self, "_impl_obj", None), action
                            )
                        except Exception:
                            pass
                        return await orig(self, *args, **kwargs)

                    return hook

                try:
                    setattr(locator_cls, method_name, make_locator_hook(original, action_name))
                except Exception:
                    pass
    except Exception:
        pass
    try:
        page_cls = getattr(_rt_api, "Page", None)
        if page_cls is not None:
            original_goto = getattr(page_cls, "goto", None)
            if original_goto is not None:
                async def patched_goto(self, *args, **kwargs):
                    result = await original_goto(self, *args, **kwargs)
                    try:
                        await _rt_capture_action(
                            None,
                            "goto",
                            page_override=getattr(self, "_impl_obj", None),
                        )
                    except Exception:
                        pass
                    return result

                try:
                    page_cls.goto = patched_goto
                except Exception:
                    pass
    except Exception:
        pass
    try:
        assertions_cls = getattr(_rt_api, "LocatorAssertions", None)
        if assertions_cls is not None:
            for method_name in (
                "to_be_visible",
                "to_be_attached",
                "to_be_enabled",
                "to_be_disabled",
                "to_be_checked",
                "to_be_hidden",
                "to_have_text",
                "to_contain_text",
                "to_have_value",
                "to_have_attribute",
                "to_have_class",
                "to_have_count",
                "to_have_css",
                "to_have_id",
                "to_have_role",
                "to_be_empty",
                "to_be_editable",
                "to_be_focused",
                "to_be_in_viewport",
                "to_have_accessible_name",
                "to_have_accessible_description",
                "to_have_js_property",
                "to_have_values",
                "to_match_aria_snapshot",
            ):
                original = getattr(assertions_cls, method_name, None)
                if original is None:
                    continue

                def make_assert_hook(orig, name):
                    async def hook(self, *args, **kwargs):
                        status = "passed"
                        try:
                            result = await orig(self, *args, **kwargs)
                        except Exception:
                            status = "failed"
                            try:
                                impl = getattr(getattr(self, "_impl_obj", None), "_actual_locator", None)
                                await _rt_capture_action(impl, "assert", status=status)
                            except Exception:
                                pass
                            raise
                        try:
                            impl = getattr(getattr(self, "_impl_obj", None), "_actual_locator", None)
                            await _rt_capture_action(impl, "assert", status=status, extra={"assertion": name})
                        except Exception:
                            pass
                        return result

                    return hook

                try:
                    setattr(assertions_cls, method_name, make_assert_hook(original, method_name))
                except Exception:
                    pass
    except Exception:
        pass


_rt_install_action_hooks()
# --- end reintest instrumentation ---
'''


def anchors(code):
    found = []
    for line_number, line in enumerate(code.splitlines(), start=1):
        match = ANCHOR_RE.match(line)
        if not match:
            continue
        try:
            data = json.loads(match.group(1))
        except Exception:
            continue
        if isinstance(data, dict):
            found.append({"line": line_number, "data": data})
    return found


def redact(text, secret):
    if not text:
        return text
    if isinstance(text, bytes):
        text = text.decode("utf-8", "replace")
    values = secret if isinstance(secret, (list, tuple, set)) else [secret]
    out = str(text)
    for value in sorted(
        {str(item) for item in values if item and len(str(item)) >= 4},
        key=len,
        reverse=True,
    ):
        out = out.replace(value, "***")
    return out


def failed_anchor_index(steps, stderr):
    # Tracebacks come from the instrumented copy, e.g.
    #   File "/tmp/generated-test-instrumented.py", line 42, in run_test
    line_numbers = [
        int(value)
        for value in re.findall(
            r"instrumented\.py[\"']?,\s*line (\d+)", stderr or ""
        )
    ]
    if not line_numbers:
        return 0
    error_line = line_numbers[-1]
    selected = 0
    for index, step in enumerate(steps):
        if step["line"] <= error_line:
            selected = index
        else:
            break
    return selected


def classify_failure(status, signature, stderr):
    if status != "failed":
        return None
    text = ("%s\n%s" % (signature or "", stderr or "")).lower()
    script_error_tokens = (
        "modulenotfounderror",
        "no module named",
        "importerror",
        "syntaxerror",
        "indentationerror",
        "attributeerror",
    )
    environment_tokens = (
        "econnrefused",
        "err_connection",
        "net::err",
        "enotfound",
        "getaddrinfo",
        "connection refused",
        "connection reset",
        "connection aborted",
        "ssl",
        "certificate",
        "unauthorized",
        "invalid credentials",
        "authentication failed",
        "login failed",
        "auth setup",
        "playwright install",
        "executable doesn't exist",
        "browsertype.launch",
        "host not found",
        "name or service not known",
    )
    if any(token in text for token in script_error_tokens):
        return "script_error"
    if any(token in text for token in environment_tokens):
        return "environment_issue"
    if 'unexpected value "http' in text and "/login" in text:
        # An authenticated page unexpectedly landing on /login is a session
        # setup failure, not evidence that the tested feature is broken.
        return "environment_issue"
    if "assertionerror" in text:
        locator_miss = (
            "element(s) not found",
            "waiting for get_by",
            "waiting for locator",
            "actual value: none",
            "strict mode violation",
        )
        if any(token in text for token in locator_miss):
            return "test_fragility"
        # A Chinese expectation against an all-English page is a wrong-language
        # test expectation, not proof that the product is broken.
        if re.search(r"[一-鿿]", signature or "") and not re.search(
            r"[一-鿿]", stderr or ""
        ):
            return "test_fragility"
        # A value mismatch can be a product bug, a stale expectation, or a
        # wrong assertion target. The deterministic runner cannot tell these
        # apart, so route it to test_fragility (repair loop + page evidence) instead
        # of confidently marking a product defect and skipping repair.
        if "actual value" in text or "expected to" in text:
            return "test_fragility"
    fragile_tokens = (
        "timeout",
        "waiting for",
        "strict mode violation",
        "detached",
        "element is not visible",
        "element is not attached",
        "not found",
        "no element",
        "intercepts pointer events",
        "execution context was destroyed",
    )
    if any(token in text for token in fragile_tokens):
        return "test_fragility"
    if "assertionerror" in text or "to_have_" in text or "expected" in text:
        return "test_fragility"
    return "test_fragility"


def _capture_block(indent, index, desc):
    literal = json.dumps(str(desc or ""), ensure_ascii=False)
    return (
        "%stry:\n"
        "%s    await __reintest_capture(page, %d, %s)\n"
        "%sexcept Exception:\n"
        "%s    pass\n"
        % (indent, indent, int(index), literal, indent, indent)
    )


def _anchor_entries(lines):
    entries = []
    for position, line in enumerate(lines):
        match = ANCHOR_RE.match(line)
        if not match:
            continue
        try:
            data = json.loads(match.group(1))
        except Exception:
            continue
        if isinstance(data, dict):
            entries.append({"position": position, "data": data})
    return entries


def _inject_video(code, enabled):
    """Add video recording to the first browser.new_context() call."""
    if not enabled or "record_video_dir" in code or "record_video_size" in code:
        return code
    match = re.search(
        r"(?:await\s+)?[A-Za-z_][A-Za-z0-9_.]*\.new_context\s*\(", code
    )
    if not match:
        return code
    injection = (
        'record_video_dir=_rt_os.environ.get("REINTEST_VIDEO_DIR"), '
        'record_video_size={"width": 1280, "height": 720}, '
    )
    return code[: match.end()] + injection + code[match.end() :]


def _inject_viewport(code, run_settings):
    """Apply runSettings.device viewport to the first new_context() call."""
    device = str((run_settings or {}).get("device") or "").lower()
    viewports = {
        "desktop": {"width": 1920, "height": 1080},
        "laptop": {"width": 1440, "height": 900},
        "mobile": {"width": 390, "height": 844},
    }
    viewport = viewports.get(device)
    if not viewport or "viewport" in code:
        return code
    match = re.search(
        r"(?:await\s+)?[A-Za-z_][A-Za-z0-9_.]*\.new_context\s*\(", code
    )
    if not match:
        return code
    injection = f"viewport={json.dumps(viewport)}, "
    return code[: match.end()] + injection + code[match.end() :]


def _inject_locale(code):
    """Use the same browser locale as exploration/verification unless the script chose one."""
    if "locale=" in code:
        return code
    match = re.search(
        r"(?:await\s+)?[A-Za-z_][A-Za-z0-9_.]*\.new_context\s*\(", code
    )
    if not match:
        return code
    injection = 'locale=_rt_os.environ.get("PAGE_LOCALE") or "zh-CN", '
    return code[: match.end()] + injection + code[match.end() :]


def _insert_prelude(code):
    lines = code.splitlines(keepends=True)
    insert_at = 0
    last_import = -1
    for position, line in enumerate(lines):
        if re.match(r"^(?:import|from)\s", line):
            last_import = position
    if last_import >= 0:
        insert_at = last_import + 1
    else:
        while insert_at < len(lines) and (
            not lines[insert_at].strip()
            or lines[insert_at].lstrip().startswith("#")
        ):
            insert_at += 1
    prelude = INSTRUMENTED_PRELUDE
    if not prelude.endswith("\n"):
        prelude += "\n"
    lines.insert(insert_at, prelude)
    return "".join(lines)


def instrument(code, video_enabled):
    """Return an instrumented copy of the generated script."""
    # Some generated scripts do `import playwright` and then use
    # `playwright.async_api.*`. Importing the submodule once makes that
    # attribute available without changing the script's own code.
    if "playwright.async_api" in code and not re.search(
        r"(?:^|\n)\s*(?:from\s+playwright\s+import\s+async_api|"
        r"from\s+playwright\.async_api\s+import|"
        r"import\s+playwright\.async_api)",
        code,
    ):
        code = "from playwright import async_api\n" + code
    lines = code.splitlines(keepends=True)
    entries = _anchor_entries(lines)
    insertions = []
    for order in range(1, len(entries)):
        previous = entries[order - 1]
        current = entries[order]
        indent_match = re.match(r"^(\s*)", lines[current["position"]])
        indent = indent_match.group(1) if indent_match else "        "
        step = previous["data"]
        index = step.get("i")
        if not isinstance(index, int):
            index = order - 1
        insert_at = current["position"]
        if insert_at > 0 and re.match(r"^\s*#\s*->", lines[insert_at - 1]):
            # Keep the step's descriptive comment together with its anchor.
            insert_at -= 1
        insertions.append((insert_at, _capture_block(indent, index, step.get("desc"))))
    if entries:
        finally_position = None
        for position, line in enumerate(lines):
            if FINALLY_RE.match(line):
                finally_position = position
        if finally_position is None:
            # Some scripts close the browser at the end of run_test() without a
            # finally block; capture the last step just before the entry call.
            for position, line in enumerate(lines):
                if FINAL_CALL_RE.match(line):
                    finally_position = position
        if finally_position is not None:
            last = entries[-1]
            indent_match = re.match(r"^(\s*)", lines[last["position"]])
            indent = indent_match.group(1) if indent_match else "        "
            index = last["data"].get("i")
            if not isinstance(index, int):
                index = len(entries) - 1
            insertions.append(
                (
                    finally_position,
                    _capture_block(indent, index, last["data"].get("desc")),
                )
            )
    for position, block in sorted(insertions, key=lambda item: item[0], reverse=True):
        lines.insert(position, block)
    # Mark the active natural-language step so action-level instrumentation can
    # attach every click/fill/select/assertion to its plan step.
    step_markers = []
    for entry in _anchor_entries(lines):
        data = entry["data"]
        index = data.get("i")
        if not isinstance(index, int):
            continue
        line = lines[entry["position"]]
        indent_match = re.match(r"^(\s*)", line)
        indent = indent_match.group(1) if indent_match else ""
        desc = json.dumps(data.get("desc") or "", ensure_ascii=False)
        step_type = json.dumps(data.get("type") or "action", ensure_ascii=False)
        step_markers.append(
            (
                entry["position"] + 1,
                "%s__reintest_set_step(%d, %s, %s)\n" % (indent, index, desc, step_type),
            )
        )
    for position, marker in sorted(step_markers, key=lambda item: item[0], reverse=True):
        lines.insert(position, marker)
    instrumented = "".join(lines)
    instrumented = _inject_video(instrumented, video_enabled)
    instrumented = _insert_prelude(instrumented)
    return instrumented


def _forward_script_output(stdout_text, secret):
    """Re-emit step/touch evidence; send ordinary stdout to stderr."""
    emitted_steps = set()
    if isinstance(stdout_text, bytes):
        stdout_text = stdout_text.decode("utf-8", "replace")
    for raw_line in (stdout_text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        try:
            event = json.loads(line)
        except Exception:
            print(redact(line, secret)[:4000], file=sys.stderr, flush=True)
            continue
        if isinstance(event, dict) and event.get("type") in ("touch", "step"):
            emit(event)
            if event.get("type") == "step" and isinstance(event.get("stepIndex"), int):
                emitted_steps.add(event["stepIndex"])
        else:
            print(redact(line, secret)[:4000], file=sys.stderr, flush=True)
    return emitted_steps


def _find_video(output_dir, video_dir):
    candidates = []
    for root in (video_dir, output_dir):
        try:
            candidates.extend(root.rglob("*.webm"))
        except Exception:
            continue
    files = [path for path in candidates if path.is_file()]
    if not files:
        return None
    return str(max(files, key=lambda path: path.stat().st_size))


def main():
    job = json.load(sys.stdin)
    code_path = Path(job["codePath"])
    code = code_path.read_text(encoding="utf-8")
    output_dir = Path(job["outputDir"])
    output_dir.mkdir(parents=True, exist_ok=True)
    video_dir = output_dir / "video"
    video_dir.mkdir(parents=True, exist_ok=True)
    execution_id = job.get("executionId")
    case_result_id = job.get("caseResultId")
    emit({"type": "start", "executionId": execution_id, "caseResultId": case_result_id})

    env = {
        **os.environ,
        "PYTHONUNBUFFERED": "1",
        "BASE_URL": str(job.get("baseUrl") or "").strip(),
        "PAGE_LOCALE": str(os.environ.get("PAGE_LOCALE") or "zh-CN"),
        "REINTEST_OUTPUT_DIR": str(output_dir),
        "REINTEST_VIDEO_DIR": str(video_dir),
    }
    for key, value in (job.get("variables") or {}).items():
        if not isinstance(key, str) or not key:
            continue
        if key in {
            "BASE_URL",
            "TEST_USERNAME",
            "TEST_PASSWORD",
            "STORAGE_STATE",
            "PYTHONUNBUFFERED",
        } or key.startswith("REINTEST_"):
            continue
        env[key] = "" if value is None else str(value)
    credentials = job.get("credentials") or {}
    secret = [
        str(credentials.get("password") or "")
    ] + [str(value) for value in (job.get("redactValues") or []) if value]
    if credentials.get("username"):
        env["TEST_USERNAME"] = str(credentials["username"])
    if credentials.get("password"):
        env["TEST_PASSWORD"] = str(credentials["password"])
    if job.get("storageStatePath"):
        env["STORAGE_STATE"] = str(job["storageStatePath"])

    instrumented_path = code_path.with_name(code_path.stem + "-instrumented.py")
    try:
        instrumented_path.write_text(
            _inject_locale(
                _inject_viewport(instrument(code, True), job.get("runSettings") or {})
            ),
            encoding="utf-8",
        )
    except Exception as exc:
        print("[runner] failed to instrument script: %s" % exc, file=sys.stderr, flush=True)

    try:
        total_steps = len(anchors(instrumented_path.read_text(encoding="utf-8")))
    except Exception:
        total_steps = 0
    emit(
        {
            "type": "phase",
            "phase": "running_script",
            "label": "执行测试脚本",
            "stepTotal": total_steps,
            "pageUrl": str(job.get("baseUrl") or "") or None,
        }
    )

    started = time.time()
    status = "passed"
    signature = None
    error = None
    stderr = ""
    video_path = None
    emitted_steps = set()
    try:
        proc = subprocess.run(
            [sys.executable, str(instrumented_path)],
            env=env,
            capture_output=True,
            text=True,
            timeout=job.get("timeoutSeconds") or 900,
        )
        emitted_steps = _forward_script_output(proc.stdout or "", secret)
        stderr = redact(proc.stderr or "", secret)[-8000:]
        if stderr:
            print(stderr, file=sys.stderr, flush=True)
        if proc.returncode != 0:
            status = "failed"
            lines = [line.strip() for line in stderr.splitlines() if line.strip()]
            signature = lines[-1][:500] if lines else f"脚本退出码 {proc.returncode}"
            error = "\n".join(lines[-20:])[:3000]
    except subprocess.TimeoutExpired as exc:
        status = "failed"
        emitted_steps = _forward_script_output(exc.stdout or "", secret)
        stderr = redact(exc.stderr or "", secret)[-8000:]
        if stderr:
            print(stderr, file=sys.stderr, flush=True)
        signature = "脚本执行超时"
        error = str(exc)
    except Exception as exc:
        status = "failed"
        signature = f"脚本执行失败：{exc}"
        error = str(exc)

    video_path = _find_video(output_dir, video_dir)

    # Anchors are recomputed against the instrumented copy because tracebacks
    # point at its line numbers (the saved script stays untouched).
    try:
        instrumented_code = instrumented_path.read_text(encoding="utf-8")
    except Exception:
        instrumented_code = code
    steps = anchors(instrumented_code)

    if status == "passed" and steps:
        for index, entry in enumerate(steps):
            if index in emitted_steps:
                continue
            step = entry["data"]
            emit(
                {
                    "type": "step",
                    "phase": "end",
                    "stepIndex": index,
                    "plannedType": step.get("type") or "action",
                    "description": str(step.get("desc") or ""),
                    "status": "passed",
                    "actualAction": str(step.get("desc") or "脚本执行通过"),
                    "durationMs": None,
                }
            )
    elif status == "failed":
        failed_index = failed_anchor_index(steps, stderr)
        for index, entry in enumerate(steps):
            step = entry["data"]
            if index < failed_index:
                if index in emitted_steps:
                    continue
                emit(
                    {
                        "type": "step",
                        "phase": "end",
                        "stepIndex": index,
                        "plannedType": step.get("type") or "action",
                        "description": str(step.get("desc") or ""),
                        "status": "passed",
                        "actualAction": str(step.get("desc") or "脚本执行通过"),
                        "durationMs": None,
                    }
                )
            elif index == failed_index:
                emit(
                    {
                        "type": "step",
                        "phase": "end",
                        "stepIndex": index,
                        "plannedType": step.get("type") or "action",
                        "description": str(step.get("desc") or ""),
                        "status": "failed",
                        "actualAction": str(step.get("desc") or "脚本执行失败"),
                        "error": signature,
                        "durationMs": int((time.time() - started) * 1000),
                    }
                )
        if not steps:
            emit(
                {
                    "type": "step",
                    "phase": "end",
                    "stepIndex": 0,
                    "plannedType": "action",
                    "description": "执行生成的 Playwright 脚本",
                    "status": "failed",
                    "actualAction": "脚本执行失败",
                    "error": signature,
                    "durationMs": int((time.time() - started) * 1000),
                }
            )

    emit(
        {
            "type": "finish",
            "status": status,
            "failureSignature": signature,
            "failureClass": classify_failure(status, signature, stderr),
            "failureError": error,
            "failureCause": None,
            "failureFixPrompt": None,
            "videoPath": video_path,
            "durationMs": int((time.time() - started) * 1000),
        }
    )


if __name__ == "__main__":
    main()
