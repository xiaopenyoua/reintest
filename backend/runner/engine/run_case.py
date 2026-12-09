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
                return data["choices"][0]["message"]["content"]
        except Exception as error:  # pragma: no cover - network retry
            last = error
            time.sleep(1)
    raise RuntimeError("LLM request failed: %s" % last)


def parse_json(text):
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("no JSON object in model reply")
    return json.loads(text[start : end + 1])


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
      name: String(el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.value || el.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 70),
      type: el.getAttribute('type') || '',
      disabled: Boolean(el.disabled)
    }))
  };
}
"""


def observe(page):
    return page.evaluate(OBSERVE_JS)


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


ACTION_SYSTEM = (
    "You are a QA agent controlling a Chromium browser. Advance the given test step by choosing ONE action at a time. "
    "Reply with JSON only: {\"thought\": string, \"action\": \"click|fill|press|goto|scroll|done\", \"elementIndex\": number, "
    "\"text\": string, \"key\": string, \"url\": string}. "
    "Use elementIndex from INTERACTIVE ELEMENTS. Choose done only when the step is satisfied. "
    "If the step is exploratory (browse/read/scroll through sections) and you have performed at least one action, choose done; "
    "do not repeat scrolling or clicking without a concrete goal."
)

ASSERT_SYSTEM = (
    "You are a QA agent judging whether a test assertion passed in the current browser page. "
    "Reply with JSON only: {\"passed\": boolean, \"reason\": string}. Base the verdict strictly on the visible text, URL and interactive elements. Write reason in Simplified Chinese."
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
              label: (
                el.getAttribute('aria-label') ||
                el.getAttribute('placeholder') ||
                el.innerText ||
                el.getAttribute('title') ||
                ''
              ).trim().replace(/\s+/g, ' ').slice(0, 80),
              href: el.getAttribute('href') || ''
            })"""
        )
        meta.update({key: value for key, value in info.items() if value})
    except Exception:
        pass
    return meta


def execute_action(page, decision):
    action = str(decision.get("action", "")).lower()
    index = decision.get("elementIndex")
    locator = None
    if isinstance(index, int):
        locator = page.locator('[data-reintest-agent-id="%d"]' % index).first
    if action == "click":
        meta = element_meta(locator, index)
        locator.click()
        return "点击元素 %s" % index, meta
    if action == "fill":
        meta = element_meta(locator, index)
        locator.fill(str(decision.get("text", "")))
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
    touch_seq = 0
    actual = []
    error = None
    passed = False
    try:
        if planned_type == "assertion":
            obs = observe(page)
            reply = parse_json(
                llm(
                    decision_messages(
                        ASSERT_SYSTEM,
                        "ASSERTION: %s\n\n%s" % (description, observation_text(obs)),
                        page,
                        output_dir,
                        "assert-%d" % (step_index + 1),
                    ),
                    600,
                )
            )
            passed = bool(reply.get("passed"))
            actual.append(("断言%s：%s" % ("通过" if passed else "失败", reply.get("reason", ""))).strip())
            touch_seq += 1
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
                reply = parse_json(
                    llm(
                        decision_messages(
                            ACTION_SYSTEM,
                            "TEST: %s\nSTEP %d: %s\nBASE URL: %s\nPREVIOUS ACTIONS: %s\n\n%s"
                            % (
                                job.get("caseName") or job.get("caseKey"),
                                step_index + 1,
                                description,
                                base_url,
                                " | ".join(history[-4:]),
                                observation_text(obs),
                            ),
                            page,
                            output_dir,
                            "act-%d-%d" % (step_index + 1, decision_index + 1),
                        ),
                        800,
                    )
                )
                action = str(reply.get("action", ""))
                if action == "done":
                    passed = True
                    break
                summary, element_meta_info = execute_action(page, reply)
                history.append(summary)
                actual.append(summary)
                page.wait_for_load_state("networkidle", timeout=5000) if False else None
                page.wait_for_timeout(700)
                touch_seq += 1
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
                if exploratory and decision_index >= 1:
                    passed = True
                    break
                if len(history) >= 2 and history[-1] == history[-2]:
                    passed = True
                    break
            if not passed:
                error = "步骤在 %d 次动作后仍未完成" % MAX_DECISIONS_PER_STEP
    except Exception as exc:
        error = str(exc)
        passed = False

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
    base_url = job.get("baseUrl") or ""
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
    analysis = None
    video_path = None
    started = time.time()
    try:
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
            if base_url:
                page.goto(base_url, wait_until="domcontentloaded", timeout=30000)
                page.wait_for_timeout(700)
            for index, step in enumerate(steps):
                result = run_step(page, step, index, output_dir, base_url, job)
                if not result["passed"]:
                    status = "failed"
                    failure_signature = result.get("error") or "断言失败"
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
        analysis = None
        traceback.print_exc(file=sys.stderr)

    finish = {
        "type": "finish",
        "status": status,
        "failureSignature": failure_signature,
        "failureClass": "test_fragility" if status == "failed" else None,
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
