#!/usr/bin/env python3
"""Playwright + LLM test agent. Reads one job JSON from stdin and emits NDJSON events."""
import base64
import json
import os
import re
import sys
import time
import traceback
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

LLM_BASE = os.environ.get("LLM_BASE_URL", "").rstrip("/")
LLM_KEY = os.environ.get("LLM_API_KEY", "")
LLM_MODEL = os.environ.get("LLM_MODEL", "")

MAX_DECISIONS_PER_STEP = 6


def emit(payload):
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def llm(messages, max_tokens=1200):
    if not LLM_BASE or not LLM_MODEL:
        raise RuntimeError("LLM is not configured")
    body = json.dumps(
        {
            "model": LLM_MODEL,
            "messages": messages,
            "temperature": 0,
            "max_tokens": max_tokens,
        }
    ).encode()
    last = None
    for _ in range(3):
        try:
            req = urllib.request.Request(
                LLM_BASE + "/chat/completions",
                data=body,
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer " + LLM_KEY,
                },
            )
            with urllib.request.urlopen(req, timeout=90) as resp:
                data = json.load(resp)
                message = data["choices"][0]["message"]
                content = message.get("content")
                if isinstance(content, list):
                    content = "".join(
                        part.get("text", "")
                        for part in content
                        if isinstance(part, dict)
                    )
                if not content:
                    # Some OpenAI-compatible reasoning gateways put the answer in
                    # reasoning_content and leave content null.
                    content = message.get("reasoning_content") or ""
                if not isinstance(content, str) or not content.strip():
                    raise RuntimeError("LLM returned empty content")
                return content
        except Exception as error:  # pragma: no cover - network retry
            last = error
            time.sleep(1)
    raise RuntimeError("LLM request failed: %s" % last)


def parse_json(text):
    if not isinstance(text, str):
        raise ValueError("model reply is not text")
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    decoder = json.JSONDecoder()
    for index, char in enumerate(text):
        if char != "{":
            continue
        try:
            value, _ = decoder.raw_decode(text[index:])
            return value
        except json.JSONDecodeError:
            continue
    raise ValueError("no JSON object in model reply")


def classify_engine_error(message):
    lowered = str(message or "").lower()
    if any(
        token in lowered
        for token in (
            "llm",
            "json",
            "model reply",
            "empty content",
            "timed out",
            "步骤在",
        )
    ):
        return "agent_error"
    return "test_fragility"


def image_content(path, mime="image/png"):
    try:
        data = base64.b64encode(Path(path).read_bytes()).decode()
        return {"type": "image_url", "image_url": {"url": "data:%s;base64,%s" % (mime, data)}}
    except Exception:
        return None


def decision_messages(system, text, page, temp_dir, name):
    content = [{"type": "text", "text": text}]
    try:
        shot = Path(temp_dir) / (name + ".jpg")
        page.screenshot(path=str(shot), type="jpeg", quality=70)
        image = image_content(shot, "image/jpeg")
        if image:
            content.append(image)
    except Exception:
        pass
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": content},
    ]


def decide_json(system, text, page, temp_dir, name, max_tokens):
    """Ask for one JSON decision, retrying when the model returns prose."""
    last = None
    for attempt in range(2):
        suffix = "" if attempt == 0 else "\nIMPORTANT: reply with ONE JSON object only, no prose."
        try:
            reply = llm(
                decision_messages(
                    system + suffix,
                    text,
                    page,
                    temp_dir,
                    "%s-%d" % (name, attempt + 1),
                ),
                max_tokens,
            )
            return parse_json(reply)
        except Exception as error:
            last = error
    raise last


OBSERVE_JS = r"""
() => {
  document.querySelectorAll('[data-reintest-agent-id]').forEach((el) => el.removeAttribute('data-reintest-agent-id'));
  const nodes = Array.from(document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[contenteditable="true"]')).filter((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  });
  nodes.forEach((el, index) => el.setAttribute('data-reintest-agent-id', String(index)));
  return {
    url: location.href,
    title: document.title,
    text: (document.body ? document.body.innerText : '').slice(0, 4500),
    elements: nodes.slice(0, 70).map((el, index) => ({
      i: index,
      role: el.getAttribute('role') || el.tagName.toLowerCase(),
      name: String(
        el.getAttribute('type') === 'password'
          ? (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || 'password') + ' (value hidden)'
          : el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.value || el.getAttribute('title') || ''
      ).trim().replace(/\s+/g, ' ').slice(0, 70),
      type: el.getAttribute('type') || '',
      disabled: Boolean(el.disabled)
    }))
  };
}
"""


def observe(page):
    return page.evaluate(OBSERVE_JS)


def settle_page(page, timeout=4.0):
    """Wait for a SPA to render stable visible content after a navigation/action."""
    deadline = time.time() + timeout
    last = None
    stable = 0
    while time.time() < deadline:
        try:
            text = page.evaluate("document.body ? document.body.innerText : ''")
        except Exception:
            text = ""
        if text and text == last:
            stable += 1
        else:
            stable = 0
        last = text
        lowered = str(text).lower()
        loading = "loading" in lowered or "加载中" in str(text)
        if len(str(text).strip()) > 40 and stable >= 2 and not loading:
            return
        page.wait_for_timeout(250)


def observation_text(obs):
    lines = [
        "URL: " + str(obs.get("url")),
        "TITLE: " + str(obs.get("title")),
        "VISIBLE TEXT:",
        str(obs.get("text", ""))[:3500],
        "INTERACTIVE ELEMENTS:",
    ]
    for el in obs.get("elements", [])[:60]:
        lines.append(
            "[%s] role=%s name=%s type=%s disabled=%s"
            % (el.get("i"), el.get("role"), el.get("name"), el.get("type"), el.get("disabled"))
        )
    return "\n".join(lines)


def substitute(text, job):
    """Resolve non-secret plan placeholders for the model.

    Credential placeholders are normalized to canonical TEST_* tokens and are
    resolved only inside execute_action's fill call, so the LLM prompt never
    contains a username/password value (and therefore cannot persist or echo it).
    """
    if not isinstance(text, str):
        return text
    base_url = str(job.get("baseUrl") or "").rstrip("/")
    variables = job.get("variables") or {}

    def lookup(name):
        upper = name.upper()
        if name in variables and upper not in {"BASE_URL", "BASEURL", "TIMESTAMP", "TS", "NOW"}:
            return str(variables[name])
        if upper in ("BASE_URL", "BASEURL"):
            return base_url
        if re.search(r"(EMAIL|USERNAME|LOGIN|USER)$", upper):
            return "${TEST_USERNAME}"
        if re.search(r"(PASSWORD|PASSWD|PASS|PWD|SECRET)", upper):
            return "${TEST_PASSWORD}"
        if upper.endswith("URL"):
            return base_url
        if upper in ("TIMESTAMP", "TS", "NOW"):
            return str(int(time.time() * 1000))
        return None

    def replace(match):
        name = match.group(1) or match.group(2)
        value = lookup(name)
        return value if value not in (None, "") else match.group(0)

    return re.sub(r"\$\{([A-Za-z0-9_]+)\}|\$\(([A-Za-z0-9_]+)\)", replace, text)


def resolve_fill_text(text, job):
    """Insert the real credential only at the Playwright fill boundary."""
    if not isinstance(text, str):
        return text
    credentials = job.get("credentials") or {}
    username = str(credentials.get("username") or "")
    password = str(credentials.get("password") or "")
    resolved = re.sub(
        r"\$\{(?:TEST_USERNAME|USERNAME|EMAIL|TEST_EMAIL)\}",
        username,
        text,
        flags=re.I,
    )
    resolved = re.sub(
        r"\$\{(?:TEST_PASSWORD|PASSWORD|PASSWD|PWD)\}",
        password,
        resolved,
        flags=re.I,
    )
    remaining = re.search(r"\$\{[A-Za-z0-9_]+\}|\$\([A-Za-z0-9_]+\)", resolved)
    if remaining:
        raise RuntimeError("unresolved placeholder: %s" % remaining.group(0))
    return resolved


def next_touch_seq(job):
    job["touchSeq"] = int(job.get("touchSeq") or 0) + 1
    return job["touchSeq"]


ACTION_SYSTEM = (
    "You are a QA agent controlling a Chromium browser. Advance the given test step by choosing ONE action at a time. "
    "Reply with JSON only: {\"thought\": string, \"action\": \"click|fill|press|goto|scroll|done\", \"elementIndex\": number, "
    "\"elementName\": string, \"elementRole\": string, \"text\": string, \"key\": string, \"url\": string}. "
    "Use elementIndex from INTERACTIVE ELEMENTS and copy the exact elementName and elementRole for that element; "
    "the runner uses the name as a fallback when the SPA re-renders between observation and action. "
    "Choose done only when the step is satisfied. "
    "If the step is exploratory (browse/read/scroll through sections) and you have performed at least one action, choose done; "
    "do not repeat scrolling or clicking without a concrete goal. "
    "The step text may be Chinese while the page is in another language: match the semantic intent to the actual visible labels, "
    "never refuse an action just because the page text is English or does not literally match the Chinese wording. "
    "For credential inputs, return exactly ${TEST_USERNAME} or ${TEST_PASSWORD} as the fill text; the runner replaces these tokens "
    "locally with the stored account. Never invent, guess, or echo a real username/password."
)

ASSERT_SYSTEM = (
    "You are a QA agent judging whether a test assertion passed in the current browser page. "
    "Reply with JSON only: {\"passed\": boolean, \"reason\": string}. Base the verdict strictly on the visible text, URL and interactive elements. Write reason in Simplified Chinese. "
    "The assertion text may be Chinese while the page is English (or another language): accept the semantically equivalent visible label, "
    "for example 登录/Log In, 登录页/Log In, Email地址/Email, 邮箱/Email, 密码/Password, 忘记密码/Forgot Password, 记住我/Remember Me, "
    "回到顶部/Back to top, 跳转到主要内容/Skip to main content, 搜索/Search, 书籍/Books, 书架/Shelves, 新建/Create, 设置/Settings, "
    "登录按钮/Log In button. Only fail when the behavior/state is genuinely absent, "
    "not because the wording language differs. Fail only when the expected state cannot be found in any equivalent wording."
)

ANALYZE_SYSTEM = (
    "You analyze a failed browser test. Reply with JSON only: {\"error\": string, \"cause\": string, \"fix\": string}. "
    "error is what failed, cause is why, fix is concrete guidance for a coding agent. Write the values in Simplified Chinese. Keep each under 400 characters."
)


def element_meta(locator, index):
    meta = {"index": index}
    try:
        box = locator.bounding_box()
        if box:
            meta["box"] = {
                "x": round(box["x"], 1),
                "y": round(box["y"], 1),
                "width": round(box["width"], 1),
                "height": round(box["height"], 1),
            }
    except Exception:
        pass
    try:
        info = locator.evaluate(
            """el => ({
              tag: (el.tagName || '').toLowerCase(),
              role: el.getAttribute('role') || '',
              name: (
                el.getAttribute('aria-label') ||
                el.innerText ||
                el.getAttribute('placeholder') ||
                el.getAttribute('title') ||
                ''
              ).trim().replace(/\\s+/g, ' ').slice(0, 120),
              label: (
                el.getAttribute('aria-label') ||
                el.getAttribute('placeholder') ||
                el.innerText ||
                el.getAttribute('title') ||
                ''
              ).trim().replace(/\\s+/g, ' ').slice(0, 120),
              placeholder: el.getAttribute('placeholder') || '',
              type: el.getAttribute('type') || '',
              inputName: el.getAttribute('name') || '',
              testId: el.getAttribute('data-testid') || el.getAttribute('data-test-id') || '',
              elementId: el.id || '',
              href: el.getAttribute('href') || ''
            })"""
        )
        meta.update({key: value for key, value in info.items() if value})
    except Exception:
        pass
    return meta


def resolve_locator(page, decision):
    """Resolve an element by name/role first, then by the observation index.

    SPAs can re-render between the observation sent to the model and the
    action coming back, invalidating data-reintest-agent-id. The model copies
    the element name/role so we can recover without clicking a stale index.
    """
    role = str(decision.get("elementRole") or "").strip().lower()
    name = str(decision.get("elementName") or "").strip()
    role_map = {"a": "link", "input": "textbox", "textarea": "textbox", "select": "combobox"}
    role = role_map.get(role, role)
    if name:
        try:
            if role:
                locator = page.get_by_role(role, name=re.compile(re.escape(name), re.I)).first
            else:
                locator = page.get_by_text(name, exact=False).first
            if locator.count():
                return locator
        except Exception:
            pass
    index = decision.get("elementIndex")
    if isinstance(index, int):
        locator = page.locator('[data-reintest-agent-id="%d"]' % index).first
        try:
            if locator.count():
                return locator
        except Exception:
            pass
        try:
            observe(page)
        except Exception:
            pass
        locator = page.locator('[data-reintest-agent-id="%d"]' % index).first
        try:
            if locator.count():
                return locator
        except Exception:
            pass
    return None


def execute_action(page, decision, job):
    action = str(decision.get("action", "")).lower()
    index = decision.get("elementIndex")
    locator = None
    if action != "goto" and action != "scroll" and action != "done":
        locator = resolve_locator(page, decision)
        if locator is None:
            raise RuntimeError("target element disappeared before %s (index=%s name=%r)" % (
                action, index, decision.get("elementName") or "",
            ))
    if action == "click":
        meta = element_meta(locator, index)
        locator.click()
        return "点击元素 %s" % index, meta
    if action == "fill":
        meta = element_meta(locator, index)
        locator.fill(resolve_fill_text(str(decision.get("text", "")), job))
        return "填写元素 %s" % index, meta
    if action == "press":
        meta = element_meta(locator, index) if locator is not None else None
        if locator is not None:
            locator.press(str(decision.get("key") or "Enter"))
        else:
            page.keyboard.press(str(decision.get("key") or "Enter"))
        return "按键 %s" % (decision.get("key") or "Enter"), meta
    if action == "goto":
        url = str(decision.get("url") or "")
        if not url:
            raise RuntimeError("goto without url")
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        return "打开 %s" % url, None
    if action == "scroll":
        page.mouse.wheel(0, 700)
        return "滚动页面", None
    if action == "done":
        return "完成", None
    raise RuntimeError("unsupported action: %s" % action)


def capture(page, output_dir, name, data=None):
    png = output_dir / (name + ".png")
    html = output_dir / (name + ".html")
    try:
        page.screenshot(path=str(png), full_page=False)
    except Exception:
        png = None
    try:
        html.write_text(page.content(), encoding="utf-8")
    except Exception:
        html = None
    if data is not None:
        data["screenshotPath"] = str(png) if png else None
        data["htmlPath"] = str(html) if html else None


def run_step(page, step, step_index, output_dir, base_url, job):
    description = str(step.get("description") or "")
    model_description = substitute(description, job)
    planned_type = "assertion" if step.get("type") == "assertion" else "action"
    item = {
        "type": "step",
        "phase": "start",
        "stepIndex": step_index,
        "plannedType": planned_type,
        "description": description,
        "status": "running",
        "actualAction": description,
    }
    emit(item)
    started = time.time()
    actual = []
    error = None
    error_class = None
    passed = False
    try:
        if planned_type == "assertion":
            settle_page(page, 8.0)
            obs = observe(page)
            reply = decide_json(
                ASSERT_SYSTEM,
                "ASSERTION: %s\n\n%s" % (model_description, observation_text(obs)),
                page,
                output_dir,
                "assert-%d" % (step_index + 1),
                600,
            )
            passed = reply.get("passed") is True
            actual.append(("断言%s：%s" % ("通过" if passed else "失败", reply.get("reason", ""))).strip())
            touch_seq = next_touch_seq(job)
            touch = {
                "type": "touch",
                "seq": touch_seq,
                "pageUrl": obs.get("url"),
                "pageTitle": obs.get("title"),
                "action": actual[-1],
            }
            capture(page, output_dir, "touch-%d-%d" % (step_index + 1, touch_seq), touch)
            emit(touch)
        else:
            history = []
            exploratory = any(
                keyword in description.lower()
                for keyword in ["浏览", "查看", "阅读", "滚动", "browse", "read", "scroll"]
            )
            for decision_index in range(MAX_DECISIONS_PER_STEP):
                obs = observe(page)
                reply = decide_json(
                    ACTION_SYSTEM,
                    "TEST: %s\nSTEP %d: %s\nBASE URL: %s\nPREVIOUS ACTIONS: %s\n\n%s"
                    % (
                        job.get("caseName") or job.get("caseKey"),
                        step_index + 1,
                        model_description,
                        base_url,
                        " | ".join(history[-4:]),
                        observation_text(obs),
                    ),
                    page,
                    output_dir,
                    "act-%d-%d" % (step_index + 1, decision_index + 1),
                    800,
                )
                action = str(reply.get("action", ""))
                if action == "done":
                    passed = True
                    break
                before_url = page.url
                summary, element_meta_info = execute_action(page, reply, job)
                history.append(summary)
                actual.append(summary)
                page.wait_for_load_state("networkidle", timeout=5000) if False else None
                settle_page(page, 8.0)
                navigated = action in ("click", "goto") and page.url != before_url
                touch_seq = next_touch_seq(job)
                after = observe(page)
                touch = {
                    "type": "touch",
                    "seq": touch_seq,
                    "pageUrl": after.get("url"),
                    "pageTitle": after.get("title"),
                    "action": summary,
                    "elementMeta": element_meta_info,
                }
                capture(page, output_dir, "touch-%d-%d" % (step_index + 1, touch_seq), touch)
                emit(touch)
                if navigated:
                    # A navigation is the completion signal for most plan
                    # actions; clicking again on the new page usually hits a
                    # different element at the same stale index.
                    passed = True
                    break
                if exploratory and decision_index >= 1 and action != "done":
                    error = "探索步骤在 2 次动作后未显式完成"
                    break
                if len(history) >= 2 and history[-1] == history[-2]:
                    error = "模型重复相同动作，步骤未显式完成"
                    break
            if not passed and not error:
                error = "步骤在 %d 次动作后仍未完成" % MAX_DECISIONS_PER_STEP
    except Exception as exc:
        error = str(exc)
        error_class = classify_engine_error(error)
        passed = False

    if not passed and not error_class:
        error_class = "agent_error" if planned_type == "action" else "test_fragility"

    obs = observe(page)
    item = {
        "type": "step",
        "phase": "end",
        "stepIndex": step_index,
        "plannedType": planned_type,
        "description": description,
        "status": "passed" if passed else "failed",
        "actualAction": "；".join([a for a in actual if a])[:2000] or description,
        "durationMs": int((time.time() - started) * 1000),
        "pageUrl": obs.get("url"),
        "pageTitle": obs.get("title"),
        "error": error,
    }
    capture(page, output_dir, "step-%d" % (step_index + 1), item)
    emit(item)
    return {
        "passed": passed,
        "error": error,
        "errorClass": error_class,
        "description": description,
        "actualAction": item["actualAction"],
        "pageText": str(obs.get("text", ""))[:2000],
        "screenshotPath": item.get("screenshotPath"),
    }


def analyze_failure(result, job):
    try:
        reply = parse_json(
            llm(
                [
                    {"role": "system", "content": ANALYZE_SYSTEM},
                    {
                        "role": "user",
                        "content": (
                            [
                                {
                                    "type": "text",
                                    "text": "TEST: %s\nSTEP: %s\nACTIONS: %s\nERROR: %s\nPAGE TEXT:\n%s"
                                    % (
                                        job.get("caseKey"),
                                        result.get("description"),
                                        result.get("actualAction"),
                                        result.get("error"),
                                        result.get("pageText"),
                                    ),
                                }
                            ]
                            + (
                                [image_content(result["screenshotPath"])]
                                if result.get("screenshotPath")
                                and image_content(result["screenshotPath"])
                                else []
                            )
                        ),
                    },
                ],
                900,
            )
        )
        return reply
    except Exception:
        return None


def main():
    job = json.load(sys.stdin)
    execution_id = job["executionId"]
    case_result_id = job["caseResultId"]
    output_dir = Path(job["outputDir"])
    output_dir.mkdir(parents=True, exist_ok=True)
    video_dir = output_dir / "video"
    video_dir.mkdir(parents=True, exist_ok=True)
    base_url = str(job.get("baseUrl") or "").rstrip("/")
    steps = job.get("steps") or []
    storage_state = job.get("storageStatePath")
    run_settings = job.get("runSettings") or {}
    device = str(run_settings.get("device") or "inherit").lower()
    viewports = {
        "desktop": {"width": 1920, "height": 1080},
        "laptop": {"width": 1440, "height": 900},
        "mobile": {"width": 390, "height": 844},
    }
    try:
        step_timeout = int(run_settings.get("stepTimeoutMs") or 0) or 8000
    except (TypeError, ValueError):
        step_timeout = 8000
    step_timeout = max(1000, min(step_timeout, 120000))

    emit({"type": "start", "executionId": execution_id, "caseResultId": case_result_id})
    status = "passed"
    failure_signature = None
    failure_class = None
    analysis = None
    video_path = None
    started = time.time()
    try:
        emit(
            {
                "type": "phase",
                "phase": "browser",
                "label": "启动浏览器",
                "stepTotal": len(steps),
                "pageUrl": base_url or None,
            }
        )
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            context_kwargs = {
                "viewport": viewports.get(device, {"width": 1280, "height": 800}),
                "record_video_dir": str(video_dir),
                "ignore_https_errors": True,
                "accept_downloads": False,
            }
            if storage_state and Path(storage_state).is_file():
                context_kwargs["storage_state"] = storage_state
            context = browser.new_context(**context_kwargs)
            page = context.new_page()
            page.set_default_timeout(step_timeout)
            emit(
                {
                    "type": "phase",
                    "phase": "opening",
                    "label": "打开目标页面",
                    "stepTotal": len(steps),
                    "pageUrl": base_url or None,
                }
            )
            if base_url:
                page.goto(base_url, wait_until="domcontentloaded", timeout=30000)
                settle_page(page, 8.0)
            for index, step in enumerate(steps):
                result = run_step(page, step, index, output_dir, base_url, job)
                if not result["passed"]:
                    status = "failed"
                    failure_signature = result.get("error") or "断言失败"
                    failure_class = result.get("errorClass") or "test_fragility"
                    analysis = analyze_failure(result, job)
                    break
            context.close()
            browser.close()
            videos = list(video_dir.glob("*.webm"))
            if videos:
                video_path = str(max(videos, key=lambda p: p.stat().st_size))
    except Exception as exc:
        status = "failed"
        failure_signature = str(exc)
        failure_class = classify_engine_error(exc)
        analysis = None
        traceback.print_exc(file=sys.stderr)

    finish = {
        "type": "finish",
        "status": status,
        "failureSignature": failure_signature,
        "failureClass": failure_class if status == "failed" else None,
        "durationMs": int((time.time() - started) * 1000),
        "videoPath": video_path,
    }
    if analysis:
        finish["failureError"] = str(analysis.get("error", ""))[:1500]
        finish["failureCause"] = str(analysis.get("cause", ""))[:1500]
        finish["failureFixPrompt"] = str(analysis.get("fix", ""))[:1500]
    emit(finish)


if __name__ == "__main__":
    main()
