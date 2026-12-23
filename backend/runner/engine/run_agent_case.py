#!/usr/bin/env python3
"""Reintest runtime browser agent.

Executes one natural-language test case in a live Chromium session:
observe -> decide -> act -> verify -> record.
Reads one JSON job from stdin, emits NDJSON events to stdout.

This engine is the execution source of truth for runtime mode. It never
requires a pre-generated Playwright script and records action telemetry for
the run page (screenshots, target boxes, page element inventories).
"""
import base64
import json
import os
import re
import sys
import time
import traceback
import urllib.request
from pathlib import Path
from urllib.parse import urljoin, urlparse

from playwright.sync_api import sync_playwright

LLM_BASE = os.environ.get("LLM_BASE_URL", "").rstrip("/")
LLM_KEY = os.environ.get("LLM_API_KEY", "")
LLM_MODEL = os.environ.get("RUNTIME_AGENT_MODEL") or os.environ.get("LLM_MODEL", "")
VISION_ENABLED = os.environ.get("RUNTIME_AGENT_VISION", "0") != "0"
AGENT_SOUL = ""


def emit(payload):
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def log(message):
    print("[runtime-agent] " + str(message), file=sys.stderr, flush=True)


def llm(messages, max_tokens=1600, timeout=35):
    if not LLM_BASE or not LLM_MODEL:
        raise RuntimeError("LLM is not configured for runtime agent")
    body = json.dumps(
        {
            "model": LLM_MODEL,
            "messages": messages,
            "temperature": 0,
            "max_tokens": max_tokens,
        }
    ).encode("utf-8")
    last = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(
                LLM_BASE + "/chat/completions",
                data=body,
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer " + LLM_KEY,
                },
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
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
                    content = message.get("reasoning_content") or ""
                if not isinstance(content, str) or not content.strip():
                    raise RuntimeError("LLM returned empty content")
                return content
        except Exception as error:  # pragma: no cover - network path
            last = error
            time.sleep(0.8 + attempt * 0.7)
    raise RuntimeError("LLM request failed: %s" % last)


def parse_json(text):
    if not isinstance(text, str):
        raise ValueError("model reply is not text")
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    decoder = json.JSONDecoder()
    for index, char in enumerate(cleaned):
        if char != "{":
            continue
        try:
            value, _ = decoder.raw_decode(cleaned[index:])
            if isinstance(value, dict):
                return value
        except json.JSONDecodeError:
            continue
    raise ValueError("no JSON object in model reply")


def image_content(path):
    if not VISION_ENABLED or not path:
        return None
    try:
        data = base64.b64encode(Path(path).read_bytes()).decode("ascii")
        return {
            "type": "image_url",
            "image_url": {"url": "data:image/jpeg;base64," + data},
        }
    except Exception:
        return None


def ask_json(system, text, image_path=None, max_tokens=1600):
    last = None
    for attempt in range(3):
        suffix = "" if attempt == 0 else "\n只返回一个合法 JSON 对象，不要输出任何解释。"
        content = [{"type": "text", "text": text}]
        image = image_content(image_path) if attempt == 0 else None
        if image:
            content.append(image)
        full_system = ((AGENT_SOUL + "\n\n" + system) if AGENT_SOUL else system) + suffix
        messages = [
            {"role": "system", "content": full_system},
            {"role": "user", "content": content},
        ]
        try:
            return parse_json(llm(messages, max_tokens=max_tokens))
        except Exception as error:
            last = error
    raise RuntimeError("model JSON reply failed: %s" % last)


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"


# ---------------------------------------------------------------------------
# Placeholder substitution / credential boundaries
# ---------------------------------------------------------------------------

def substitute_text(text, job):
    """Resolve non-secret placeholders for prompts and actions.

    Credentials are normalized to ${TEST_USERNAME}/${TEST_PASSWORD} tokens and
    resolved only immediately before a Playwright fill call.
    """
    if not isinstance(text, str):
        return text
    base_url = str(job.get("baseUrl") or "").rstrip("/")
    entry_url = str(job.get("entryUrl") or job.get("entry") or base_url)
    variables = job.get("variables") or {}
    timestamp = os.environ.get("TEST_TIMESTAMP") or str(int(time.time() * 1000))

    def lookup(name):
        upper = name.upper()
        if name in variables and upper not in {"BASE_URL", "BASEURL", "TIMESTAMP", "TS", "NOW"}:
            return str(variables[name])
        if upper in ("BASE_URL", "BASEURL", "ENTRY_URL", "ENTRYURL"):
            return entry_url
        if re.search(r"(EMAIL|USERNAME|LOGIN|USER)$", upper):
            return "${TEST_USERNAME}"
        if re.search(r"(PASSWORD|PASSWD|PASS|PWD|SECRET)", upper):
            return "${TEST_PASSWORD}"
        if upper.endswith("URL"):
            return base_url
        if upper in ("TIMESTAMP", "TS", "NOW"):
            return timestamp
        return None

    def replace(match):
        name = match.group(1) or match.group(2)
        value = lookup(name)
        return value if value not in (None, "") else match.group(0)

    resolved = re.sub(
        r"\$\{([A-Za-z0-9_]+)\}|\$\(([A-Za-z0-9_]+)\)", replace, text
    )
    resolved = re.sub(
        r"<\s*(?:时间戳|时间|timestamp|time)\s*>",
        timestamp,
        resolved,
        flags=re.I,
    )
    return resolved


def resolve_fill_text(text, job):
    """Insert real credentials only at the Playwright boundary."""
    if not isinstance(text, str):
        return text
    credentials = job.get("credentials") or {}
    username = str(credentials.get("username") or "")
    password = str(credentials.get("password") or "")
    if re.search(r"\$\{(?:TEST_USERNAME|USERNAME|EMAIL|TEST_EMAIL)\}", text, re.I) and not username:
        raise RuntimeError("需要测试账号用户名，但当前环境未配置测试账号")
    if re.search(r"\$\{(?:TEST_PASSWORD|PASSWORD|PASSWD|PWD)\}", text, re.I) and not password:
        raise RuntimeError("需要测试账号密码，但当前环境未配置测试账号")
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


def safe_text(text, job):
    value = str(text)
    credentials = job.get("credentials") or {}
    for key in ("password", "username"):
        secret = credentials.get(key)
        if secret:
            value = value.replace(str(secret), "***")
    return value


# ---------------------------------------------------------------------------
# Page observation
# ---------------------------------------------------------------------------

OBSERVE_JS = r"""
(action) => {
  const tag = action && action.tag !== false;
  const selector = [
    'a', 'button', 'input', 'textarea', 'select', 'summary',
    '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]',
    '[role="option"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]',
    '[role="combobox"]', '[role="searchbox"]', '[role="spinbutton"]',
    '[contenteditable="true"]', '[role="slider"]'
  ].join(',');
  let nodes;
  if (tag) {
    document.querySelectorAll('[data-rt-id]').forEach((el) => el.removeAttribute('data-rt-id'));
    const isVisible = (el) => {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (rect.width <= 0 || rect.height <= 0) return false;
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      if (el.getAttribute('aria-hidden') === 'true') return false;
      return true;
    };
    const primary = Array.from(document.querySelectorAll(selector)).filter(isVisible);
    const seen = new Set(primary);
    const pointer = Array.from(document.querySelectorAll('div,span,li')).filter((el) => {
      if (seen.has(el)) return false;
      if (!isVisible(el)) return false;
      if (el.closest(selector)) return false;
      if (el.querySelector(selector)) return false;
      const style = window.getComputedStyle(el);
      if (style.cursor !== 'pointer') return false;
      const text = String(el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length > 300) return false;
      const rect = el.getBoundingClientRect();
      const inView = rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
      if (!inView) return false;
      return true;
    }).slice(0, 70);
    nodes = primary.concat(pointer);
    nodes.forEach((el, index) => el.setAttribute('data-rt-id', String(index)));
  } else {
    nodes = Array.from(document.querySelectorAll('[data-rt-id]'));
  }
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const labelFor = (el) => {
    const aria = clean(el.getAttribute('aria-label'));
    if (aria) return aria;
    const id = el.getAttribute('id');
    if (id) {
      try {
        const lbl = document.querySelector('label[for="' + CSS.escape(id) + '"]');
        if (lbl) return clean(lbl.innerText || lbl.textContent);
      } catch (error) {}
    }
    const wrapper = el.closest('label');
    if (wrapper) return clean(wrapper.innerText || wrapper.textContent);
    try {
      const labels = el.labels;
      if (labels && labels.length) {
        return clean(Array.from(labels).map((x) => x.innerText || x.textContent).join(' '));
      }
    } catch (error) {}
    // Many React component libraries render <dt>Label</dt><dd><input/></dd>
    // or label/control wrappers without associating them via for/id.
    let cursor = el;
    for (let depth = 0; depth < 4 && cursor; depth += 1) {
      const previous = cursor.previousElementSibling;
      if (previous && !previous.contains(el)) {
        const text = clean(previous.innerText || previous.textContent || '');
        if (text && text.length <= 80 && !text.includes('\n')) return text;
      }
      cursor = cursor.parentElement;
    }
    return '';
  };
  const roleFor = (el) => {
    const explicit = clean(el.getAttribute('role'));
    if (explicit) return explicit;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'select') return 'combobox';
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
      if (type === 'search') return 'searchbox';
      if (type === 'number') return 'spinbutton';
      if (type === 'range') return 'slider';
      return 'textbox';
    }
    return tag;
  };
  const nameFor = (el, role, label) => {
    const aria = clean(el.getAttribute('aria-label'));
    if (aria) return aria;
    const tag = (el.tagName || '').toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      if (type === 'submit' || type === 'button' || type === 'reset') {
        return clean(el.getAttribute('value'));
      }
      if (type === 'password') {
        return label || clean(el.getAttribute('placeholder')) || clean(el.getAttribute('name')) || 'password';
      }
      return (
        label ||
        clean(el.getAttribute('placeholder')) ||
        clean(el.getAttribute('title')) ||
        clean(el.getAttribute('name')) ||
        clean((el.parentElement && el.parentElement.innerText) || '').slice(0, 120) ||
        ''
      );
    }
    const labelledBy = clean(el.getAttribute('aria-labelledby'));
    if (labelledBy) {
      const parts = labelledBy.split(/\s+/).map((id) => {
        const target = document.getElementById(id);
        return target ? clean(target.innerText || target.textContent) : '';
      }).filter(Boolean);
      if (parts.length) return parts.join(' ');
    }
    return (
      clean(el.innerText || '') ||
      clean(el.getAttribute('title')) ||
      clean(el.getAttribute('alt')) ||
      clean(el.getAttribute('placeholder')) ||
      clean((el.parentElement && el.parentElement.innerText) || '').slice(0, 120) ||
      ''
    );
  };
  const items = nodes.map((el) => {
    const rect = el.getBoundingClientRect();
    const tag = (el.tagName || '').toLowerCase();
    const role = roleFor(el);
    const label = labelFor(el);
    const name = nameFor(el, role, label);
    const type = (el.getAttribute('type') || '').toLowerCase();
    const rawIndex = el.getAttribute('data-rt-id');
    const index = rawIndex != null ? parseInt(rawIndex, 10) : -1;
    const optionNodes = tag === 'select' ? Array.from(el.options || []).slice(0, 40) : [];
    let value = '';
    try {
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        value = type === 'password' ? '(hidden)' : clean(el.value || '').slice(0, 100);
      }
    } catch (error) {}
    return {
      i: index,
      tag: tag,
      role: role,
      name: name.slice(0, 120),
      label: label.slice(0, 120),
      placeholder: clean(el.getAttribute('placeholder')).slice(0, 120),
      testId: (el.getAttribute('data-testid') || el.getAttribute('data-test-id') || '').slice(0, 120),
      dataTest: (el.getAttribute('data-test') || '').slice(0, 120),
      type: type,
      href: (el.getAttribute('href') || '').slice(0, 300),
      elementId: (el.id || '').slice(0, 120),
      nameAttr: (el.getAttribute('name') || '').slice(0, 120),
      value: value,
      options: optionNodes.map((opt) => ({
        value: opt.value,
        label: clean(opt.text || opt.label || opt.value).slice(0, 120),
        selected: Boolean(opt.selected),
      })),
      disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      expanded: el.getAttribute('aria-expanded') === 'true' ? true : el.getAttribute('aria-expanded') === 'false' ? false : null,
      ariaSelected: el.getAttribute('aria-selected') === 'true' ? true : el.getAttribute('aria-selected') === 'false' ? false : null,
      checked: typeof el.checked === 'boolean'
        ? el.checked
        : el.getAttribute('aria-checked') === 'true'
          ? true
          : el.getAttribute('aria-checked') === 'false'
            ? false
            : null,
      inViewport: rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth,
      box: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  });
  const headings = Array.from(document.querySelectorAll('h1,h2,h3'))
    .map((el) => clean(el.innerText || el.textContent))
    .filter(Boolean)
    .slice(0, 40);
  return {
    url: location.href,
    title: document.title,
    text: (document.body ? document.body.innerText : '').slice(0, 6000),
    headings: headings,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    scrollY: window.scrollY,
    elements: items.slice(0, 260),
  };
}
"""


INIT_ALERT_SCRIPT = r"""
(() => {
  try {
    const KEY = '__rt_alerts';
    const sel = '[role="alert"], [role="status"], [aria-live="assertive"], [aria-live="polite"], [class*="toast" i], [class*="Toast"], [class*="notification" i], [class*="Notification"]';
    const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    let timer = null;
    const capture = () => {
      const found = Array.from(document.querySelectorAll(sel))
        .map((el) => clean(el.innerText || el.textContent))
        .filter((text) => text && text.length >= 4 && text.length <= 400);
      if (!found.length) return;
      let list = [];
      try { list = JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch (error) {}
      if (!Array.isArray(list)) list = [];
      let changed = false;
      for (const text of found) {
        if (!list.includes(text)) { list.push(text); changed = true; }
      }
      if (changed) {
        if (list.length > 30) list = list.slice(-30);
        try { sessionStorage.setItem(KEY, JSON.stringify(list)); } catch (error) {}
      }
    };
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; capture(); }, 60);
    };
    const start = () => {
      capture();
      const obs = new MutationObserver(schedule);
      obs.observe(document.documentElement, {subtree: true, childList: true, characterData: true});
    };
    if (document.documentElement) start();
    else document.addEventListener('DOMContentLoaded', start, {once: true});
  } catch (error) {}
})()
"""

ALERTS_JS = r"""
() => {
  const selector = '[role="alert"], [role="status"], [aria-live="assertive"], [aria-live="polite"], [class*="toast" i], [class*="Toast"], [class*="notification" i], [class*="Notification"]';
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const stored = [];
  try {
    const raw = sessionStorage.getItem('__rt_alerts');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) stored.push(...parsed.map((x) => clean(x)));
    }
  } catch (error) {}
  const live = Array.from(document.querySelectorAll(selector))
    .map((el) => clean(el.innerText || el.textContent))
    .filter((text) => text && text.length >= 4)
    .slice(0, 8);
  const out = [];
  for (const text of stored.concat(live)) {
    if (text && !out.includes(text)) out.push(text);
  }
  return out.slice(-30);
}
"""


def quick_alerts(page):
    try:
        return [str(item) for item in (page.evaluate(ALERTS_JS) or []) if str(item).strip()]
    except Exception:
        return []


def settle_page(page, timeout=8.0, alerts=None):
    """Wait for SPA content to settle without fixed sleeps as the only wait."""
    deadline = time.time() + timeout
    last_url = None
    last_title = None
    last_text = None
    stable = 0
    while time.time() < deadline:
        if alerts is not None:
            for alert_text in quick_alerts(page):
                if alert_text not in alerts:
                    alerts.append(alert_text)
        try:
            url = page.url
            title = page.title()
            text = page.evaluate("document.body ? document.body.innerText : ''")
            spinner = page.evaluate(
                """() => {
                  const nodes = document.querySelectorAll(
                    '[role="progressbar"], [aria-busy="true"], .animate-spin, ' +
                    '[class*="animate-spin"], [class*="spinner"], [class*="Spinner"]'
                  );
                  for (const el of nodes) {
                    const rect = el.getBoundingClientRect();
                    const style = window.getComputedStyle(el);
                    if (rect.width > 0 && rect.height > 0 &&
                        style.visibility !== 'hidden' && style.display !== 'none' &&
                        parseFloat(style.opacity || '1') > 0) {
                      return true;
                    }
                  }
                  return false;
                }"""
            )
        except Exception:
            page.wait_for_timeout(200)
            continue
        if url == last_url and title == last_title and text == last_text:
            stable += 1
        else:
            stable = 0
        last_url, last_title, last_text = url, title, text
        lowered = str(text or "").lower()
        text_lines = [line.strip().lower() for line in str(text or "").splitlines()]
        loading = (
            "loading" in lowered
            or "加载中" in str(text or "")
            or "正在加载" in str(text or "")
            or "please wait" in lowered
            or "processing" in text_lines
            or "保存中" in str(text or "")
            or bool(spinner)
        )
        if len(str(text or "").strip()) > 20 and stable >= 2 and not loading:
            try:
                page.wait_for_timeout(120)
                again = page.evaluate(
                    """() => {
                      const nodes = document.querySelectorAll(
                        '[role="progressbar"], [aria-busy="true"], .animate-spin, ' +
                        '[class*="animate-spin"], [class*="spinner"], [class*="Spinner"]'
                      );
                      for (const el of nodes) {
                        const rect = el.getBoundingClientRect();
                        const style = window.getComputedStyle(el);
                        if (rect.width > 0 && rect.height > 0 &&
                            style.visibility !== 'hidden' && style.display !== 'none' &&
                            parseFloat(style.opacity || '1') > 0) return true;
                      }
                      return false;
                    }"""
                )
                if not again:
                    return
                stable = 0
            except Exception:
                return
        try:
            page.wait_for_load_state("domcontentloaded", timeout=1000)
        except Exception:
            pass
        page.wait_for_timeout(220)


def frame_offset(frame):
    try:
        if frame.parent_frame is None:
            return 0.0, 0.0
        element = frame.frame_element()
        box = element.bounding_box()
        if not box:
            return 0.0, 0.0
        px, py = frame_offset(frame.parent_frame)
        return box.get("x", 0) + px, box.get("y", 0) + py
    except Exception:
        return 0.0, 0.0


def observe_page(page, output_dir, name, tag=True, save_screenshot=True):
    transient_alerts = quick_alerts(page)
    settle_page(page, alerts=transient_alerts)
    frames = list(page.frames) or [page.main_frame]
    all_elements = []
    main_data = None
    frame_texts = []
    for fi, frame in enumerate(frames):
        try:
            data = frame.evaluate(OBSERVE_JS, {"tag": tag})
        except Exception:
            continue
        if fi == 0 and isinstance(data, dict):
            main_data = data
        elif isinstance(data, dict) and data.get("text"):
            frame_texts.append("FRAME %d (%s): %s" % (fi, frame.url, str(data.get("text"))[:1200]))
        off_x, off_y = frame_offset(frame) if fi > 0 else (0.0, 0.0)
        for el in (data.get("elements") or []) if isinstance(data, dict) else []:
            local_index = el.get("i", 0)
            if fi > 0:
                box = el.get("box") or {}
                el["box"] = {
                    "x": round(float(box.get("x", 0)) + off_x, 1),
                    "y": round(float(box.get("y", 0)) + off_y, 1),
                    "width": box.get("width", 0),
                    "height": box.get("height", 0),
                }
            el["_frameIndex"] = fi
            el["_localIndex"] = local_index
            el["_frameUrl"] = frame.url
            el["i"] = len(all_elements)
            all_elements.append(el)
    if main_data is None:
        side = next((f for f in frames if f == page.main_frame), None)
        try:
            main_data = side.evaluate(OBSERVE_JS, {"tag": tag}) if side else {}
        except Exception:
            main_data = {}
        main_data["elements"] = []
    else:
        main_data["elements"] = all_elements
    if frame_texts:
        main_data["text"] = (str(main_data.get("text") or "")[:4000] + "\n" + "\n".join(frame_texts))[:6000]
    data = main_data
    data["alerts"] = []
    for text in transient_alerts + quick_alerts(page):
        if text not in data["alerts"]:
            data["alerts"].append(text)
    screenshot_path = None
    if save_screenshot:
        shot = output_dir / (name + ".jpg")
        try:
            page.screenshot(path=str(shot), type="jpeg", quality=72, full_page=False)
            screenshot_path = str(shot)
        except Exception:
            try:
                shot_png = output_dir / (name + ".png")
                page.screenshot(path=str(shot_png), type="png", full_page=False)
                screenshot_path = str(shot_png)
            except Exception:
                screenshot_path = None
    data["screenshotPath"] = screenshot_path
    data["at"] = now_iso()
    return data


def page_entry(snapshot):
    return {
        "url": str(snapshot.get("url") or ""),
        "title": str(snapshot.get("title") or ""),
        "status": None,
        "screenshotPath": snapshot.get("screenshotPath"),
        "error": snapshot.get("error"),
        "at": snapshot.get("at") or now_iso(),
        "elementCount": len(snapshot.get("elements") or []),
        "elements": snapshot.get("elements") or [],
        "viewport": snapshot.get("viewport") or {"width": 1920, "height": 1080},
    }


def observation_text(obs, element_limit=130):
    elements = obs.get("elements") or []
    in_view = [el for el in elements if el.get("inViewport")]
    others = [el for el in elements if not el.get("inViewport")]
    selected = in_view[: max(60, element_limit - 25)] + others[: max(0, element_limit - len(in_view[: max(60, element_limit - 25)]))]
    selected = selected[:element_limit]
    selected.sort(key=lambda el: ((el.get("box") or {}).get("y", 0), (el.get("box") or {}).get("x", 0)))
    lines = [
        "URL: " + str(obs.get("url") or ""),
        "TITLE: " + str(obs.get("title") or ""),
        "HEADINGS: " + " | ".join([str(h) for h in (obs.get("headings") or [])[:12]]),
        "VISIBLE TEXT:",
        str(obs.get("text") or "")[:3000],
        "INTERACTIVE ELEMENTS (use elementIndex + exact role/name from this list):",
    ]
    for el in selected:
        parts = [
            "[%s]" % el.get("i"),
            "role=%s" % el.get("role"),
            "name=%r" % el.get("name"),
            "tag=%s" % el.get("tag"),
        ]
        if el.get("label") and el.get("label") != el.get("name"):
            parts.append("label=%r" % el.get("label"))
        if el.get("placeholder"):
            parts.append("placeholder=%r" % el.get("placeholder"))
        if el.get("testId"):
            parts.append("testid=%r" % el.get("testId"))
        if el.get("dataTest"):
            parts.append("data-test=%r" % el.get("dataTest"))
        if el.get("href"):
            parts.append("href=%r" % el.get("href"))
        if el.get("elementId"):
            parts.append("id=%r" % el.get("elementId"))
        if el.get("type"):
            parts.append("type=%s" % el.get("type"))
        if el.get("value") and el.get("value") != "(hidden)":
            parts.append("value=%r" % str(el.get("value"))[:120])
        if el.get("options"):
            opts = ", ".join([o.get("label") or o.get("value") or "" for o in el.get("options")[:12]])
            parts.append("options=[%s]" % opts)
        if el.get("disabled"):
            parts.append("disabled=true")
        if el.get("checked") is not None:
            parts.append("checked=%s" % str(el.get("checked")).lower())
        if el.get("expanded") is not None:
            parts.append("expanded=%s" % str(el.get("expanded")).lower())
        if el.get("ariaSelected") is True:
            parts.append("selected=true")
        if el.get("_frameIndex"):
            parts.append("iframe=%d" % el.get("_frameIndex"))
        if not el.get("inViewport"):
            parts.append("offscreen")
        lines.append(" ".join(parts))
    if len(elements) > len(selected):
        lines.append("... 还有 %d 个元素未在提示中展示（可用 scroll 查看）" % (len(elements) - len(selected)))
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Target resolution and action execution
# ---------------------------------------------------------------------------

ROLE_MAP = {
    "a": "link",
    "button": "button",
    "input": "textbox",
    "textarea": "textbox",
    "select": "combobox",
}


def normalize_role(role):
    text = str(role or "").strip().lower()
    return ROLE_MAP.get(text, text)


def css_attr_escape(value):
    return str(value).replace("\\", "\\\\").replace('"', '\\"')


def find_hint(obs, decision):
    hint = {}
    idx = decision.get("elementIndex")
    elements = obs.get("elements") or []
    if isinstance(idx, int) and 0 <= idx < len(elements):
        # The runtime attributes index might not equal the element index when a
        # partial observation was used, so match by i when available.
        for el in elements:
            if el.get("i") == idx or el.get("i") == decision.get("elementIndex"):
                hint = dict(el)
                break
        if not hint:
            hint = dict(elements[idx])
    return hint


def build_target(decision, hint):
    target = decision.get("target") if isinstance(decision.get("target"), dict) else {}
    out = {}
    for key in ("role", "name", "label", "placeholder", "testId", "href", "css", "selector"):
        if isinstance(target.get(key), str) and target.get(key).strip():
            out[key] = target.get(key).strip()
    if not out.get("role"):
        out["role"] = target.get("role") or decision.get("elementRole") or hint.get("role") or ""
    if not out.get("name"):
        out["name"] = target.get("name") or decision.get("elementName") or hint.get("name") or ""
    for key in ("label", "placeholder", "testId", "href", "elementId", "nameAttr"):
        if not out.get(key) and hint.get(key):
            mapped = "testId" if key == "testId" else key
            out[mapped] = hint.get(key)
    if not out.get("label") and hint.get("label"):
        out["label"] = hint.get("label")
    # extra fallback for anchor links
    if hint.get("href") and not out.get("href"):
        out["href"] = hint.get("href")
    out["exact"] = bool(target.get("exact")) if isinstance(target.get("exact"), bool) else False
    return out


def candidate_locators(scope, target, decision, hint):
    """Yield (locator, strategy) candidates in semantic priority order."""
    role = normalize_role(target.get("role") or "")
    name = str(target.get("name") or "")
    exact = bool(target.get("exact")) or False
    label = str(target.get("label") or "")
    placeholder = str(target.get("placeholder") or "")
    test_id = str(target.get("testId") or "")
    href = str(target.get("href") or "")
    css = str(target.get("css") or target.get("selector") or "")
    element_id = str(target.get("elementId") or hint.get("elementId") or "")
    name_attr = str(target.get("nameAttr") or hint.get("nameAttr") or "")

    if test_id:
        yield scope.get_by_test_id(test_id), "testid:%s" % test_id
        esc = css_attr_escape(test_id)
        yield scope.locator(
            '[data-testid="%s"], [data-test-id="%s"], [data-test="%s"]' % (esc, esc, esc)
        ), "data-test:%s" % test_id
    if label:
        yield scope.get_by_label(label, exact=exact), "label:%s" % label
    if placeholder:
        yield scope.get_by_placeholder(placeholder, exact=exact), "placeholder:%s" % placeholder
    if role and name:
        yield scope.get_by_role(role, name=name, exact=exact), "role:%s[%s]" % (role, name)
    elif role:
        yield scope.get_by_role(role), "role:%s" % role
    if name and not (role and name):
        yield scope.get_by_text(name, exact=exact), "text:%s" % name
    if href:
        yield scope.locator('a[href="%s"]' % css_attr_escape(href)), "href:%s" % href
    if element_id:
        yield scope.locator('[id="%s"]' % css_attr_escape(element_id)), "id:%s" % element_id
    if name_attr:
        yield scope.locator('[name="%s"]' % css_attr_escape(name_attr)), "name:%s" % name_attr
    if css:
        try:
            yield scope.locator(css), "css:%s" % css[:120]
        except Exception:
            pass


def choose_visible(locator, expected_box=None):
    """Return (nth_index, box) for the best visible candidate."""
    try:
        count = locator.count()
    except Exception:
        return None
    if count <= 0:
        return None
    candidates = []
    limit = min(count, 40)
    for index in range(limit):
        item = locator.nth(index)
        try:
            if not item.is_visible():
                continue
            box = item.bounding_box()
            if not box:
                continue
            candidates.append((index, box))
        except Exception:
            continue
    if not candidates:
        return None
    if len(candidates) == 1:
        return candidates[0]
    if expected_box:
        try:
            ex = float(expected_box.get("x", 0)) + float(expected_box.get("width", 0)) / 2
            ey = float(expected_box.get("y", 0)) + float(expected_box.get("height", 0)) / 2
            best = min(
                candidates,
                key=lambda pair: (
                    (pair[1]["x"] + pair[1]["width"] / 2 - ex) ** 2
                    + (pair[1]["y"] + pair[1]["height"] / 2 - ey) ** 2
                ),
            )
            return best
        except Exception:
            pass
    return candidates[0]


def resolve_locator(page, decision, obs):
    hint = find_hint(obs, decision)
    idx = decision.get("elementIndex")
    target = build_target(decision, hint)
    expected_box = hint.get("box") if isinstance(hint.get("box"), dict) else None

    frame = page.main_frame
    frame_index = hint.get("_frameIndex") if isinstance(hint, dict) else None
    if isinstance(frame_index, int) and 0 <= frame_index < len(page.frames):
        frame = page.frames[frame_index]
    local_index = hint.get("_localIndex") if isinstance(hint, dict) else idx
    if local_index is None:
        local_index = idx

    # 1) Current observation index has a live data attribute.
    if isinstance(local_index, int) and local_index >= 0:
        try:
            locator = frame.locator('[data-rt-id="%d"]' % local_index)
            if locator.count() == 1:
                return locator, "snapshot-index:%d" % local_index, 1, target, hint
        except Exception:
            pass

    # 2) Semantic locators, with visibility and box-proximity disambiguation.
    for candidate, strategy in candidate_locators(frame, target, decision, hint):
        try:
            picked = choose_visible(candidate, expected_box)
        except Exception:
            picked = None
        if not picked:
            continue
        nth, box = picked
        try:
            count = candidate.count()
        except Exception:
            count = 1
        loc = candidate.nth(nth) if count > 1 else candidate
        if count > 1:
            strategy = "%s#nth(%d)" % (strategy, nth)
        return loc, strategy, count, target, hint

    return None, None, 0, target, hint


def locator_box(locator):
    try:
        box = locator.bounding_box()
        if not box:
            return None
        return {
            "x": round(box["x"], 1),
            "y": round(box["y"], 1),
            "width": round(box["width"], 1),
            "height": round(box["height"], 1),
        }
    except Exception:
        return None


def locator_tag_name(locator):
    try:
        return str(locator.evaluate("el => (el.tagName || '').toLowerCase()"))
    except Exception:
        return ""


def action_summary(action, target, hint, decision, job):
    name = target.get("name") or hint.get("name") or ""
    role = target.get("role") or hint.get("role") or ""
    if action == "click":
        return "点击 %s %s" % (role or "元素", name)
    if action == "fill":
        raw = str(decision.get("text") or "")
        safe = raw
        credentials = job.get("credentials") or {}
        for key in ("username", "password"):
            if credentials.get(key):
                safe = safe.replace(str(credentials[key]), "***")
        return "填写 %s %s = %s" % (role or "输入框", name, safe[:120])
    if action == "select":
        option = decision.get("option") or decision.get("text") or decision.get("value") or ""
        return "选择 %s %s => %s" % (role or "下拉框", name, option)
    if action == "press":
        return "按键 %s" % (decision.get("key") or "Enter")
    if action == "goto":
        return "打开 %s" % (decision.get("url") or "")
    if action == "back":
        return "返回上一页"
    if action == "scroll":
        return "滚动页面"
    if action == "reload":
        return "刷新页面"
    if action == "wait":
        return "等待页面稳定"
    return action


def resolve_goto_url(raw_url, current_url, job):
    value = str(raw_url or "").strip()
    if not value:
        return current_url
    entry = str(job.get("entryUrl") or job.get("baseUrl") or "").strip()
    if value.startswith("http://") or value.startswith("https://"):
        return value
    try:
        if entry and value.startswith("/"):
            parsed = urlparse(entry)
            base_path = parsed.path.rstrip("/")
            if base_path and (value == base_path or value.startswith(base_path + "/")):
                return urljoin(entry, value)
            # The entry path (/demo) may be a session launcher, while app
            # routes (/clients) live at the origin root. Prefer current URL
            # origin for app-relative paths.
            return urljoin(parsed.scheme + "://" + parsed.netloc + "/", value.lstrip("/"))
        return urljoin(current_url, value)
    except Exception:
        return value


# ---------------------------------------------------------------------------
# Agent prompts
# ---------------------------------------------------------------------------

ACTION_SYSTEM = """你是 Reintest 的运行时浏览器测试 Agent。你在真实 Chromium 页面中执行自然语言测试步骤。
你必须一次只选择一个最合理的动作，并且只返回一个 JSON 对象：
{"thought":"用中文简述你的判断", "action":"click|fill|select|press|scroll|goto|back|reload|wait|done", "elementIndex":数字或null, "target":{"role":"","name":"","label":"","placeholder":"","testId":"","href":"","css":"","exact":false}, "text":"填写内容", "option":"下拉选项", "key":"按键", "url":"地址", "value":"可选"}

规则：
1. 优先使用元素清单中的 elementIndex，同时把元素清单中真实的 role/name 复制到 target 里；如果点击后 SPA 重渲染导致 index 失效，运行时会用 target 的语义信息自动恢复。
2. 只允许操作当前页面清单中真实出现的元素，禁止编造按钮、链接、标签或路由。
3. 如果一个步骤需要多个动作（例如填写多个字段、先打开菜单再选择菜单项），就逐个动作完成；只有当前步骤的目标已经完全达成时才返回 done，不要多余点击。
3.1 对于“点击某按钮/填写某字段/打开某菜单”这类动作型步骤：动作一旦成功执行，即使页面停留在原 URL、菜单仍打开或按钮可见，也应立即返回 done；不要重复点击同一个动作。只有动作执行失败或页面没有出现预期变化时才重试。
3.2 如果页面出现成功提示（toast）、状态变为 Deleted/Paid/Approved、或保存后已跳转到详情页/列表页，说明动作已完成，立即 done。
3.3 如果一个步骤包含多个子目标（例如“选择客户、填写金额并保存”），必须逐个完成全部子目标后才返回 done；看到表单已打开但字段尚未填写时不要提前 done。
3.4 如果步骤要求填写/查看的字段当前不可见，先检查页面上是否有 Advanced Settings/更多设置 开关、折叠区域、向导中的 Continue/Next/Back/Review 按钮或相关标签页（Tab）；可以切换/继续/返回后再操作。不要因为字段暂时不可见而放弃步骤，也不要把它填到其他不相关的字段里。
4. 遇到下拉框：通常先 click 打开，再 click option；如果元素是原生 select，也可以使用 action=select 并填 option。行项目或表单中的附加字段（如税率 Tax Rate、折扣 Discount、标签等）如果当前不可见，先在该行或区块附近寻找并点击 Add Tax / Add Discount / Add Item / Add ... 按钮展开控件，再操作目标字段。
4.1 如果点击列表/筛选下拉中的 option 后下拉菜单没有关闭（尤其是多选筛选），先看该 option 是否已显示 selected=true 或 checked=true：已经选中时绝不要重复点击同一个 option；需要的选项都选好后点击 Apply/应用 按钮（或点击下拉外部关闭菜单），再继续下一步。对于需要从下拉建议中选择已有记录（客户、商品、税率、付款类型等）的 combobox/autocomplete 字段，必须使用 action=select 并把完整选项放进 option，不要只 fill 后按 Enter 就假设已选中；自由文本字段（Description/Notes/Item 等）才使用 fill。
5. 如果页面正在加载或刚跳转还没稳定，返回 action=wait，不要猜测元素。
6. 需要输入测试账号时，返回 "${TEST_USERNAME}" 或 "${TEST_PASSWORD}" 作为 text，运行时会安全替换，绝不能自己编造账号密码。
7. 页面文案可能是中文或英文，按页面实际语言匹配；不要因为语言不同而拒绝执行语义相同的动作。
8. 如果元素在屏幕外但清单中可见，可以直接 click（运行时会滚动到它），或者先 scroll。
9. 如果当前步骤已经完成，必须立即返回 {"action":"done","thought":"..."}。
9.1 需要刷新页面时使用 action=reload；无目标的按键（如 F5）可以 action=press 且 target 留空。浏览器原生 alert/confirm 对话框由运行时自动处理，并记录消息供断言使用。
10. 如果站点通过入口 URL 自动登录（例如 /demo），不要用 goto 直接访问深层业务路由；优先点击页面上的可见导航链接/按钮。若发现当前被重定向到登录页，先回到入口 URL（由运行时自动重试）而不是反复填写没有配置的账号。
11. 对于“返回列表/打开某个已看到链接/进入某页面”的准备动作，一旦 URL 或页面内容已经到达目标，立刻返回 done，不要继续 wait 或重复 goto。点击列表中的行/编号/链接后 URL 已变为该记录的详情、编辑或 guided 路由（例如 /invoices/<id>、/invoices/<id>/guided、/products/<id>/edit），说明“打开”已经完成，立刻 done，不要返回列表。
11.1 如果点击 Approve、Delete、Archive、Convert 等操作后出现确认弹窗（例如 Are you sure? / Yes / Confirm / OK / Delete），必须先点击弹窗确认按钮完成提交，再返回 done；不要看到弹窗就认为动作完成。
12. Filter/Search 输入框通常输入即生效；fill 后等待结果即可，不要反复按 Enter、重复填写同一内容或点击 Clear input，除非页面明确有 Apply 按钮。操作成功或输入框已显示目标内容后立即 done。
13. 如果为了找到当前步骤要求的字段而切换了表单模式/开关（例如 Advanced Settings、更多设置、显示全部字段）并且之前步骤填写的数据被重置/丢失，必须先补回前面步骤已建立的关键数据（例如客户、行项目、金额、已选下拉项），再完成当前步骤；不要留下空表单只填写当前字段。
14. 步骤要求对主列表做筛选/搜索/查看（例如 Active/Archived 生命周期筛选）时，如果当前位于某条记录的详情或编辑页（URL 形如 /clients/<id>、/invoices/<id>/edit 等），先通过侧边栏进入对应主列表页，再操作主列表上的筛选器；不要误用详情页内嵌标签页里的同名筛选控件。
15. 在列表中定位、删除或编辑某个带唯一名称的记录时，优先使用列表顶部的 Filter/Search 输入框搜索该名称，等待列表过滤到目标行后再点击该行的 Actions 菜单；不要反复切换 Lifecycle/状态筛选或翻页来找唯一记录。除非当前步骤/断言明确要求查看 Archived、Deleted 等状态，否则不要选择 Lifecycle 的 Archived/Deleted 选项；如果当前 Lifecycle 不是 Active 导致找不到目标记录，打开 Lifecycle 菜单点击 Reset，选择 Active，并务必点击 Apply/应用（多选下拉只有点击 Apply 才会生效），然后重新输入 Filter 等待目标行出现。
16. 填写/选择表单字段时必须严格匹配步骤描述的字段名称（label/name），例如 “Select the client” 只能操作标签为 Client 的 combobox，绝不能把它填进标签为 Tags 的 Search 输入框或其他无关的 Search 框。点击 Client 下拉后如需输入搜索文本，应填入该 Client combobox 自身的输入框或它展开的下拉中用于搜索的输入框（不能填到下方 Tags/Vendor 等区域的 Search）。
17. 如果用例目标（GOAL）要求填写 Discount/折扣或完整发票编辑表单中的字段，而点击新建发票后进入的是分步引导向导（页面有 Continue/Back 步骤），并且页面上有 Advanced Settings/高级设置 开关，请在填写客户和行项目之前先打开该开关切换到完整编辑表单，再从头填写所需字段；不要等到向导中途找不到字段时才切换，否则已填数据会丢失。
18. 在发票/报价的分步向导最后一步（Review and Send / Review）需要保存时，点击 Save Draft / Save 保存草稿；如果保存成功并出现提示或跳转到列表/详情页，立即返回 done，不要反复点击 Review and Send 或 Back。"""

ASSERT_SYSTEM = """你是 Reintest 的断言判定 Agent。根据当前页面真实观察（URL、标题、可见文本、交互元素和截图）判断给定断言是否成立。
只返回 JSON：{"passed": true 或 false, "reason": "用中文说明依据"}。
必须严格基于页面实际可见内容判断，不能因为页面成功打开就判通过；如果期望的状态、文本、数量、状态或金额不存在，必须判 false。若页面语言不同但语义等价，可以接受。对于引号中要求逐字匹配的文本、金额、状态或拼写，必须逐字符核对；页面出现拼写错误（例如 apporved 与 approved 不一致）时也要判 false，并在 reason 中明确指出差异。判断列表/视图类断言时，必须核对当前列表的筛选/标签状态是否与断言一致（例如断言 Active clients 时，当前页面必须处于 Active 列表筛选；不能因为页面在 Archived 列表里看不到记录就判“不在活跃列表”）；视图状态不符合时判 false 并说明原因。判断发票/报价的 line item 内容时，如果断言要求某条 line item 的名称/描述为引号中的文本（例如 It has the line item "X" / line item description "X"），必须确认该文本出现在行项目的 Description/描述字段或详情行的描述列中，并且 unit cost 与 quantity 匹配；如果 Item/产品下拉框显示 X 但 Description/描述字段为空，应判 false 并在 reason 中指出描述字段为空。"""

ANALYZE_SYSTEM = """你分析一次运行时浏览器测试失败。只返回 JSON：
{"error":"发生了什么", "cause":"根因分析", "fix":"给修复者的具体建议", "classification":"product_defect|test_fragility|environment_issue|agent_error|unknown"}。
用简体中文，每项不超过 400 字。"""


def build_action_prompt(job, step, step_index, obs, history, failures):
    lines = [
        "CASE: %s" % (job.get("caseTitle") or job.get("caseKey") or ""),
        "GOAL: %s" % (substitute_text(job.get("caseGoal") or "", job)),
        "CURRENT STEP %d (%s): %s"
        % (
            step_index + 1,
            step.get("type") or "action",
            substitute_text(step.get("description") or "", job),
        ),
        "ENTRY URL: %s" % (job.get("entryUrl") or job.get("baseUrl") or ""),
        "RECENT ACTIONS:",
    ]
    for item in history[-12:]:
        lines.append("- " + item)
    if failures:
        lines.append("RECENT FAILURES:")
        for item in failures[-4:]:
            lines.append("- " + item)
    lines.append("")
    lines.append(observation_text(obs))
    return "\n".join(lines)


def run_assertion(page, step, step_index, job, output_dir, state):
    description = substitute_text(step.get("description") or "", job)
    obs = observe_page(page, output_dir, "step-%d-assert" % (step_index + 1), tag=True)
    recent_alerts = list(state.get("alerts") or [])
    for alert_text in obs.get("alerts") or []:
        if alert_text not in recent_alerts:
            recent_alerts.append(alert_text)
    prompt = "\n".join(
        [
            "CASE: %s" % (job.get("caseTitle") or job.get("caseKey") or ""),
            "GOAL: %s" % substitute_text(job.get("caseGoal") or "", job),
            "ASSERTION: %s" % description,
            "RECENT NOTIFICATIONS / TOASTS (captured during this run; they may have disappeared from the current DOM):",
            "\n".join("- " + item for item in recent_alerts[-12:]) or "(none)",
            "",
            observation_text(obs, element_limit=100),
        ]
    )
    try:
        reply = ask_json(ASSERT_SYSTEM, prompt, image_path=obs.get("screenshotPath"), max_tokens=800)
        passed = reply.get("passed") is True
        reason = str(reply.get("reason") or "")
    except Exception as error:
        passed = False
        reason = "断言判定失败：%s" % error
    return passed, reason, obs


def _find_visible_option(page, option):
    for candidate in (
        page.get_by_role("option", name=re.compile(re.escape(option), re.I)),
        page.get_by_text(option, exact=False),
    ):
        try:
            if candidate.count() > 0:
                picked = choose_visible(candidate)
                if picked:
                    return candidate, picked
        except Exception:
            continue
    return None


def pick_option(page, locator, option):
    """Open a native/custom combobox and click the matching visible option."""
    option = str(option or "").strip()
    if not option:
        return False

    def wait_find(seconds):
        end = time.time() + seconds
        while time.time() < end:
            match = _find_visible_option(page, option)
            if match is not None:
                return match
            page.wait_for_timeout(250)
        return _find_visible_option(page, option)

    tag = ""
    try:
        tag = locator_tag_name(locator)
    except Exception:
        pass

    # For searchable/autocomplete comboboxes, type the target value first. This
    # avoids toggling an already-open dropdown closed and lets async option
    # providers filter down to the matching record.
    if tag in ("input", "textarea"):
        try:
            locator.click(timeout=4000)
        except Exception:
            pass
        try:
            locator.fill(option, timeout=4000)
        except Exception:
            pass
        page.wait_for_timeout(350)
        try:
            page.wait_for_load_state("networkidle", timeout=1800)
        except Exception:
            pass
        settle_page(page, 1.2)
        found = wait_find(4.0)
        if found is not None:
            option_locator, picked = found
            try:
                option_locator.nth(picked[0]).click(timeout=8000)
                return True
            except Exception:
                pass
        # Some custom selects only open after focus/click; try opening once
        # more after the search value is present.
        try:
            locator.click(timeout=4000)
        except Exception:
            pass
        settle_page(page, 0.8)
        found = wait_find(2.5)
        if found is not None:
            option_locator, picked = found
            try:
                option_locator.nth(picked[0]).click(timeout=8000)
                return True
            except Exception:
                pass

    if tag not in ("input", "textarea"):
        found = wait_find(0.3)
        if found is not None:
            option_locator, picked = found
            try:
                option_locator.nth(picked[0]).click(timeout=8000)
                return True
            except Exception:
                pass
        try:
            locator.click(timeout=5000)
        except Exception:
            pass
        settle_page(page, 1.0)
        found = wait_find(2.5)
        if found is not None:
            option_locator, picked = found
            try:
                option_locator.nth(picked[0]).click(timeout=8000)
                return True
            except Exception:
                pass

    # Headless UI/react-select arrow button sits next to the input.
    for xpath in (
        "xpath=ancestor::div[1]//button",
        "xpath=following::button[1]",
    ):
        try:
            button = locator.locator(xpath).last
            if button.count() > 0:
                button.click(timeout=4000)
                settle_page(page, 0.8)
                found = wait_find(2.5)
                if found is not None:
                    option_locator, picked = found
                    option_locator.nth(picked[0]).click(timeout=8000)
                    return True
        except Exception:
            continue
    return False


# ---------------------------------------------------------------------------
# Deterministic list helpers (generic web-app patterns: Filter/Search +
# row Actions + Delete + Lifecycle/状态 filter + Apply/Reset). These handle
# cleanup and list-state verification without depending on a specific site.
# ---------------------------------------------------------------------------

def quoted_strings(text):
    values = []
    raw = str(text or "")
    for pattern in (
        r'["“]([^"”]{2,160})["”]',
        r"(?<![A-Za-z0-9_])'([^']{2,160})'(?![A-Za-z0-9_])",
    ):
        for match in re.finditer(pattern, raw):
            value = match.group(1).strip()
            if value and value not in values:
                values.append(value)
    return values


def extract_target_names(text):
    values = []
    for value in quoted_strings(text):
        if re.search(
            r"^(?:success|successfully|created|deleted|updated|approved|converted|saved)\b",
            value,
            re.I,
        ):
            continue
        if re.search(r"successfully (?:created|deleted|updated|approved|restored|converted)", value, re.I):
            continue
        values.append(value)
    return values


def _visibility_pick(candidate):
    try:
        if candidate.count() <= 0:
            return None
        picked = choose_visible(candidate)
        if not picked:
            return None
        return candidate.nth(picked[0]) if candidate.count() > 1 else candidate
    except Exception:
        return None


def lifecycle_control(page):
    try:
        candidate = page.locator("div, button, [role='button']").filter(
            has_text=re.compile(r"^\s*Lifecycle\s*:", re.I)
        )
        picked = choose_visible(candidate)
        if picked:
            count = candidate.count()
            return candidate.nth(picked[0]) if count > 1 else candidate
    except Exception:
        pass
    return None


def lifecycle_text(page):
    control = lifecycle_control(page)
    if control is None:
        return ""
    try:
        return " ".join(control.inner_text(timeout=2000).split())
    except Exception:
        return ""


def ensure_lifecycle(page, option="Active"):
    """Make a multi-select Lifecycle filter show only the desired state."""
    text = lifecycle_text(page)
    if not text:
        return False
    if re.match(r"^Lifecycle\s*:\s*" + re.escape(option) + r"\s*$", text, re.I):
        return True
    control = lifecycle_control(page)
    if control is None:
        return False
    try:
        control.click(timeout=4000)
    except Exception:
        return False
    settle_page(page, 0.7)
    # Clear any previously selected values so shared demo/account filter state
    # does not leak into this step.
    try:
        reset = _visibility_pick(
            page.get_by_role("button", name=re.compile(r"^\s*(Reset|重置)\s*$", re.I))
        )
        if reset is not None:
            reset.click(timeout=4000)
            settle_page(page, 0.5)
    except Exception:
        pass
    option_loc = None
    try:
        option_loc = _visibility_pick(
            page.get_by_role("option", name=re.compile(r"^\s*" + re.escape(option) + r"\s*$", re.I))
        )
    except Exception:
        option_loc = None
    if option_loc is None:
        try:
            option_loc = _visibility_pick(page.get_by_text(option, exact=True))
        except Exception:
            option_loc = None
    if option_loc is None:
        # Reset may have closed the dropdown; reopen and pick.
        control = lifecycle_control(page)
        if control is not None:
            try:
                control.click(timeout=4000)
                settle_page(page, 0.5)
                option_loc = _visibility_pick(
                    page.get_by_role("option", name=re.compile(r"^\s*" + re.escape(option) + r"\s*$", re.I))
                ) or _visibility_pick(page.get_by_text(option, exact=True))
            except Exception:
                option_loc = None
    if option_loc is None:
        try:
            page.keyboard.press("Escape")
        except Exception:
            pass
        return False
    try:
        option_loc.click(timeout=5000)
        settle_page(page, 0.5)
    except Exception:
        return False
    try:
        apply_btn = _visibility_pick(
            page.get_by_role("button", name=re.compile(r"^\s*(Apply|应用)\s*$", re.I))
        )
        if apply_btn is not None:
            apply_btn.click(timeout=5000)
            settle_page(page, 1.2)
    except Exception:
        pass
    try:
        page.wait_for_load_state("networkidle", timeout=2000)
    except Exception:
        pass
    settle_page(page, 1.2)
    text_after = lifecycle_text(page)
    return bool(text_after) and option.lower() in text_after.lower()


def find_filter_input(page):
    candidates = []
    try:
        candidates.append(
            page.get_by_role(
                "textbox", name=re.compile(r"(filter|search|搜索|过滤|筛选)", re.I)
            )
        )
    except Exception:
        pass
    for selector in (
        "input[placeholder*='Filter' i]",
        "input[placeholder*='Search' i]",
        "input[aria-label*='Filter' i]",
        "input[aria-label*='Search' i]",
        "input[type='search']",
    ):
        try:
            candidates.append(page.locator(selector))
        except Exception:
            pass
    for candidate in candidates:
        picked = _visibility_pick(candidate)
        if picked is not None:
            return picked
    return None


def current_filter_value(page):
    inp = find_filter_input(page)
    if inp is None:
        return ""
    try:
        return str(inp.input_value(timeout=1500) or "").strip()
    except Exception:
        return ""


def set_filter_query(page, query, wait_seconds=2.6):
    inp = find_filter_input(page)
    if inp is None:
        return False
    try:
        inp.click(timeout=3500)
    except Exception:
        pass
    try:
        inp.fill(str(query), timeout=4000)
    except Exception:
        return False
    page.wait_for_timeout(350)
    try:
        page.wait_for_load_state("networkidle", timeout=1800)
    except Exception:
        pass
    settle_page(page, wait_seconds)
    page.wait_for_timeout(250)
    return True


def find_row_with_text(page, query):
    if not query:
        return None
    for selector in ("tr", "[role='row']"):
        try:
            candidate = page.locator(selector).filter(has_text=query)
            picked = _visibility_pick(candidate)
            if picked is not None:
                return picked
        except Exception:
            continue
    # Non-table row cards (e.g. embedded Expenses/Activities tabs): find the
    # visible target text and climb to the nearest ancestor containing an
    # Actions button for that row.
    try:
        text_candidates = page.get_by_text(query, exact=False)
        picked = choose_visible(text_candidates)
        if picked:
            count = text_candidates.count()
            base = text_candidates.nth(picked[0]) if count > 1 else text_candidates
            for xpath in (
                "xpath=ancestor::*[.//button[contains(normalize-space(.), 'Actions')]][1]",
                "xpath=ancestor::*[.//*[@role='button' and contains(normalize-space(.), 'Actions')]][1]",
                "xpath=ancestor::*[.//button[contains(normalize-space(.), '操作')]][1]",
            ):
                try:
                    row = base.locator(xpath)
                    if row.count() > 0:
                        return row.first
                except Exception:
                    continue
    except Exception:
        pass
    return None


def delete_list_record(page, query):
    """Filter a list to the target record and delete it via row Actions."""
    query = str(query or "").strip()
    if not query:
        return False
    if find_filter_input(page) is None:
        return False
    if lifecycle_control(page) is not None:
        ensure_lifecycle(page, "Active")
    if not set_filter_query(page, query):
        return False
    row = find_row_with_text(page, query)
    if row is None:
        page.wait_for_timeout(1000)
        settle_page(page, 1.2)
        row = find_row_with_text(page, query)
    if row is None:
        # Some list tabs/searches filter on different columns; clear the
        # search box and match the target record by its visible row text.
        if current_filter_value(page):
            set_filter_query(page, "")
            settle_page(page, 1.0)
            row = find_row_with_text(page, query)
    if row is None:
        return False
    actions = None
    try:
        actions = _visibility_pick(
            row.locator("button, [role='button'], a").filter(
                has_text=re.compile(r"^\s*(Actions?|操作)\s*$", re.I)
            )
        )
    except Exception:
        actions = None
    if actions is None:
        try:
            actions = _visibility_pick(
                page.get_by_role("button", name=re.compile(r"^\s*(Actions?|操作)\s*$", re.I))
            )
        except Exception:
            actions = None
    if actions is None:
        return False
    try:
        actions.click(timeout=5000)
    except Exception:
        return False
    settle_page(page, 0.7)
    delete_item = None
    for candidate in (
        page.get_by_role("menuitem", name=re.compile(r"^\s*(Delete|删除)\s*$", re.I)),
        page.get_by_role("button", name=re.compile(r"^\s*(Delete|删除)\s*$", re.I)),
        page.get_by_text("Delete", exact=True),
        page.get_by_text("删除", exact=True),
    ):
        delete_item = _visibility_pick(candidate)
        if delete_item is not None:
            break
    if delete_item is None:
        try:
            page.keyboard.press("Escape")
        except Exception:
            pass
        return False
    try:
        delete_item.click(timeout=5000)
    except Exception:
        return False
    settle_page(page, 0.9)
    # Optional confirmation modal / popover.
    for candidate in (
        page.get_by_role("button", name=re.compile(r"^\s*(Yes|Confirm|OK|确定|确认)\s*$", re.I)),
        page.locator("[role='dialog'] button").filter(
            has_text=re.compile(r"^\s*(Delete|删除|Yes|Confirm)\s*$", re.I)
        ),
    ):
        confirm = _visibility_pick(candidate)
        if confirm is not None:
            try:
                confirm.click(timeout=5000)
                settle_page(page, 0.9)
            except Exception:
                pass
            break
    try:
        page.wait_for_load_state("networkidle", timeout=2200)
    except Exception:
        pass
    settle_page(page, 1.4)
    return True


def explicit_target_page(description):
    """Return the page mentioned by phrases like 'Open the Clients page'."""
    match = re.search(
        r"(?:Open|Go to|Navigate to)(?:\s+the)?\s+([A-Z][A-Za-z]*(?:\s+[A-Z][A-Za-z]*){0,3})",
        str(description or ""),
    )
    if not match:
        return ""
    words = match.group(1).split()
    while words and words[-1].lower() in ("page", "list", "tab"):
        words.pop()
    return " ".join(words)


def page_name_matches_url(page_name, url):
    if not page_name:
        return True
    slug = page_name.lower().replace(" ", "_")
    path = urlparse(str(url or "")).path.lower()
    variants = {slug, slug.replace("_", "-"), slug.replace("_", "")}
    return any(variant and variant in path for variant in variants)


def case_prior_target_names(job, step_index):
    names = []
    for item in (job.get("steps") or [])[: max(0, step_index)]:
        text = substitute_text(item.get("description") or "", job)
        for value in extract_target_names(text):
            if len(value) >= 3 and value not in names:
                names.append(value)
    names.sort(key=len, reverse=True)
    return names


def restore_list_record(page, job, step_index):
    """Filter to the case's created record and Restore it via its row Actions."""
    if find_filter_input(page) is None:
        return ""
    for query in case_prior_target_names(job, step_index):
        set_filter_query(page, query)
        row = find_row_with_text(page, query)
        if row is None and lifecycle_control(page) is not None:
            ensure_lifecycle(page, "Archived")
            set_filter_query(page, query)
            row = find_row_with_text(page, query)
        if row is None:
            continue
        actions = None
        try:
            actions = _visibility_pick(
                row.locator("button, [role='button'], a").filter(
                    has_text=re.compile(r"^\s*(Actions?|操作)\s*$", re.I)
                )
            )
        except Exception:
            actions = None
        if actions is None or actions.count() <= 0:
            continue
        try:
            actions.click(timeout=5000)
        except Exception:
            continue
        settle_page(page, 0.6)
        restore_item = None
        for candidate in (
            page.get_by_role("menuitem", name=re.compile(r"^\s*(Restore|恢复)\s*$", re.I)),
            page.get_by_role("button", name=re.compile(r"^\s*(Restore|恢复)\s*$", re.I)),
            page.get_by_text("Restore", exact=True),
            page.get_by_text("恢复", exact=True),
        ):
            restore_item = _visibility_pick(candidate)
            if restore_item is not None:
                break
        if restore_item is None:
            try:
                page.keyboard.press("Escape")
            except Exception:
                pass
            continue
        try:
            restore_item.click(timeout=5000)
        except Exception:
            continue
        settle_page(page, 1.0)
        for candidate in (
            page.get_by_role("button", name=re.compile(r"^\s*(Yes|Confirm|OK|确定|确认)\s*$", re.I)),
            page.locator("[role='dialog'] button").filter(
                has_text=re.compile(r"^\s*(Restore|恢复|Yes|Confirm)\s*$", re.I)
            ),
        ):
            confirm = _visibility_pick(candidate)
            if confirm is not None:
                try:
                    confirm.click(timeout=5000)
                    settle_page(page, 0.9)
                except Exception:
                    pass
                break
        try:
            page.wait_for_load_state("networkidle", timeout=2200)
        except Exception:
            pass
        settle_page(page, 1.2)
        return query
    return ""


def is_list_page_url(url):
    """Heuristic: exclude record detail/edit/creation routes from list helpers."""
    try:
        segments = [part for part in urlparse(str(url or "")).path.split("/") if part]
    except Exception:
        return False
    if not segments:
        return False
    original = segments[-1]
    last = original.lower()
    if last in ("create", "edit", "new", "guided") or "guided" in segments:
        return False
    if re.fullmatch(r"[A-Za-z0-9]{8,}", original) and (
        any(char.isdigit() for char in original)
        or any(char.isupper() for char in original)
    ):
        # Mixed-case or numeric IDs (e.g. WJxboYKegw, 4openZle7A, Volej2RejN,
        # l4zbq2dprO) are record routes, not list pages.
        return False
    return True


def record_macro_action(page, step, step_index, job, output_dir, state, thought, summary, label="", before_snap=None, action_type="click"):
    """Record a deterministic macro action into touches/grounding for the map."""
    if before_snap is None:
        before_snap = observe_page(
            page,
            output_dir,
            "s%d-macro-before" % (step_index + 1),
            tag=False,
        )
    after_snap = observe_page(
        page,
        output_dir,
        "s%d-macro-after" % (step_index + 1),
        tag=True,
    )
    for alert_text in (after_snap.get("alerts") or []) + (before_snap.get("alerts") or []):
        clean_alert = str(alert_text).strip()
        if clean_alert and clean_alert not in state["alerts"]:
            state["alerts"].append(clean_alert)
            state["alerts"] = state["alerts"][-20:]
    state["seq"] += 1
    seq = state["seq"]
    state["total_actions"] += 1
    step_description = substitute_text(step.get("description") or "", job)
    meta = {
        "stepIndex": step_index,
        "stepDescription": step_description,
        "stepType": step.get("type") or "action",
        "actionType": action_type,
        "phase": "action",
        "thought": thought,
        "locator": "list-record",
        "label": label,
        "role": "",
        "tag": "",
        "name": label,
        "box": None,
        "viewport": before_snap.get("viewport"),
        "beforeUrl": before_snap.get("url"),
        "beforeTitle": before_snap.get("title"),
        "afterUrl": after_snap.get("url"),
        "afterTitle": after_snap.get("title"),
        "beforeScreenshotPath": before_snap.get("screenshotPath"),
        "afterScreenshotPath": after_snap.get("screenshotPath"),
        "screenshotPath": before_snap.get("screenshotPath"),
        "status": "ok",
        "error": None,
    }
    emit(
        {
            "type": "touch",
            "seq": seq,
            "stepIndex": step_index,
            "stepDescription": step_description,
            "stepType": meta["stepType"],
            "action": summary,
            "actionType": action_type,
            "thought": thought,
            "locator": "list-record",
            "box": None,
            "viewport": before_snap.get("viewport"),
            "beforeUrl": before_snap.get("url"),
            "beforeTitle": before_snap.get("title"),
            "afterUrl": after_snap.get("url"),
            "afterTitle": after_snap.get("title"),
            "beforeScreenshotPath": before_snap.get("screenshotPath"),
            "afterScreenshotPath": after_snap.get("screenshotPath"),
            "screenshotPath": before_snap.get("screenshotPath"),
            "pageUrl": after_snap.get("url"),
            "pageTitle": after_snap.get("title"),
            "elementMeta": meta,
        }
    )
    emit(
        {
            "type": "grounding_update",
            "pagesAppend": [page_entry(before_snap), page_entry(after_snap)],
            "actionsAppend": [
                {
                    "step": step_index,
                    "stepDescription": step_description,
                    "op": action_type,
                    "description": summary,
                    "ok": True,
                    "skipped": False,
                    "error": None,
                    "note": thought,
                    "beforeUrl": before_snap.get("url"),
                    "beforeTitle": before_snap.get("title"),
                    "afterUrl": after_snap.get("url"),
                    "afterTitle": after_snap.get("title"),
                    "beforeScreenshotPath": before_snap.get("screenshotPath"),
                    "afterScreenshotPath": after_snap.get("screenshotPath"),
                    "locator": "list-record",
                    "box": None,
                }
            ],
            "activeIndex": step_index,
            "status": "running",
        }
    )
    return after_snap


def deterministic_assertion_fix(page, step, step_index, job, description, reason, output_dir, state):
    """Fix common list-state/cleanup prerequisites without depending on an LLM loop.

    Returns (changed, latest_observation).
    """
    changed = False
    latest = None
    goal_text = substitute_text(job.get("caseGoal") or "", job)
    cleanup_goal = bool(re.search(r"(cleanup|clean up|清理|删除|delete|remove)", goal_text, re.I))
    absence_assertion = bool(
        re.search(
            r"(no longer listed|not listed|listed any more|no longer appears|does not appear|no records|not appear|"
            r"no longer shown|not shown|is gone|不再列出|不再出现|不再显示|不在.*列表|已不在|已删除.*不再)",
            description,
            re.I,
        )
    )
    explicit_archived = bool(re.search(r"(archived|deleted|归档|已删除)", description, re.I))
    filter_mismatch = bool(
        re.search(r"(lifecycle|archived|deleted|筛选|filter|状态列表)", reason or "", re.I)
    )
    wants_active = bool(re.search(r"(active|活跃)", description, re.I))
    targets = extract_target_names(description)
    if absence_assertion and cleanup_goal and not targets:
        targets = case_prior_target_names(job, step_index)
    # If an earlier step in this case intentionally switched the list to
    # Archived (e.g. archive→assert listed→restore), don't reset the view
    # while handling an unrelated assertion such as the restore success toast.
    prior_steps = (job.get("steps") or [])[: max(0, step_index)]
    intentional_archived = any(
        re.search(r"(archived|归档|已删除|deleted)", substitute_text(item.get("description") or "", job), re.I)
        for item in prior_steps
    )
    list_view_assertion = bool(
        re.search(
            r"(listed|row|record|filtered|filter|list|lifecycle|筛选|列表|记录|records)",
            description,
            re.I,
        )
    )

    # 0) Restore assertion: filter to the case-created record and click its
    # row Actions -> Restore (choosing among multiple archived rows by name).
    if (
        re.search(r"(restor|恢复)", description, re.I)
        and is_list_page_url(page.url)
        and find_filter_input(page) is not None
    ):
        before_restore = observe_page(
            page,
            output_dir,
            "s%d-assert-restore-before" % (step_index + 1),
            tag=False,
        )
        restored_name = restore_list_record(page, job, step_index)
        if restored_name:
            latest = record_macro_action(
                page,
                step,
                step_index,
                job,
                output_dir,
                state,
                "按目标记录名称过滤列表，并通过该行 Actions 菜单执行 Restore",
                "恢复列表记录 '%s'" % restored_name,
                label=restored_name,
                before_snap=before_restore,
            )
            changed = True

    # 1) Shared persisted list filters (e.g. demo account remembers Archived):
    # reset to Active when the assertion expects active rows/absence and the
    # current step did not explicitly ask for Archived/Deleted.
    if is_list_page_url(page.url) and lifecycle_control(page) is not None and not explicit_archived:
        current_lifecycle = lifecycle_text(page)
        if current_lifecycle and not re.match(
            r"^Lifecycle\s*:\s*Active\s*$", current_lifecycle, re.I
        ):
            should_reset_active = (
                wants_active
                or (absence_assertion and cleanup_goal)
                or ((filter_mismatch or list_view_assertion) and not intentional_archived)
            )
            if should_reset_active:
                before = observe_page(
                    page,
                    output_dir,
                    "s%d-assert-fix-before" % (step_index + 1),
                    tag=False,
                )
                ok = ensure_lifecycle(page, "Active")
                if ok:
                    latest = record_macro_action(
                        page,
                        step,
                        step_index,
                        job,
                        output_dir,
                        state,
                        "将列表 Lifecycle 状态筛选重置为 Active 后再验证断言",
                        "列表状态筛选切换为 Active",
                        label="Lifecycle: Active",
                        before_snap=before,
                    )
                    changed = True

    # 2) Cleanup assertion: goal asks to delete test data, assertion says the
    # record must be gone. Delete the named record from its list deterministically.
    if absence_assertion and cleanup_goal and targets:
        if not is_list_page_url(page.url) or find_filter_input(page) is None:
            # A detail/edit route has no list filter; go back to its parent
            # list route first (e.g. /clients/<id> -> /clients).
            try:
                parsed = urlparse(page.url)
                segments = [part for part in parsed.path.split("/") if part]
                if len(segments) > 1:
                    parent_path = "/" + segments[0]
                    before_nav = observe_page(
                        page,
                        output_dir,
                        "s%d-assert-list-before" % (step_index + 1),
                        tag=False,
                    )
                    nav_link = None
                    try:
                        nav_link = _visibility_pick(page.locator("a[href='%s']" % parent_path))
                    except Exception:
                        nav_link = None
                    if nav_link is None:
                        try:
                            nav_link = _visibility_pick(
                                page.get_by_role(
                                    "link",
                                    name=re.compile(r"^\s*" + re.escape(segments[0]) + r"\s*$", re.I),
                                )
                            )
                        except Exception:
                            nav_link = None
                    if nav_link is not None:
                        try:
                            nav_link.click(timeout=5000)
                            settle_page(page, 1.4)
                        except Exception:
                            pass
                    else:
                        try:
                            page.goto(parsed.scheme + "://" + parsed.netloc + parent_path, wait_until="domcontentloaded", timeout=20000)
                            settle_page(page, 1.4)
                        except Exception:
                            pass
                    latest = record_macro_action(
                        page,
                        step,
                        step_index,
                        job,
                        output_dir,
                        state,
                        "返回对应实体列表页以执行清理断言并删除目标记录",
                        "返回列表页 %s" % parent_path,
                        label=parent_path,
                        before_snap=before_nav,
                    )
                    changed = True
            except Exception:
                pass
    if absence_assertion and cleanup_goal and targets and is_list_page_url(page.url) and find_filter_input(page) is not None:
        for query in targets:
            if lifecycle_control(page) is not None:
                if ensure_lifecycle(page, "Active"):
                    pass
            before = observe_page(
                page,
                output_dir,
                "s%d-assert-delete-before" % (step_index + 1),
                tag=False,
            )
            if delete_list_record(page, query):
                latest = record_macro_action(
                    page,
                    step,
                    step_index,
                    job,
                    output_dir,
                    state,
                    "按断言目标记录名称过滤列表，并通过该行 Actions 菜单删除记录",
                    "删除列表记录 '%s'" % query,
                    label=query,
                    before_snap=before,
                )
                changed = True
                break

    # 3) Assertion about a specific row failed with a stale/missing filter:
    # re-apply the target name as the list filter and reset Active state.
    if (
        not changed
        and targets
        and is_list_page_url(page.url)
        and find_filter_input(page) is not None
        and filter_mismatch
    ):
        query = targets[0]
        if current_filter_value(page) != query:
            before = observe_page(
                page,
                output_dir,
                "s%d-assert-filter-before" % (step_index + 1),
                tag=False,
            )
            if set_filter_query(page, query):
                latest = record_macro_action(
                    page,
                    step,
                    step_index,
                    job,
                    output_dir,
                    state,
                    "重新将断言中的目标名称填入列表 Filter 并等待结果刷新",
                    "筛选列表 '%s'" % query,
                    label=query,
                    before_snap=before,
                )
                changed = True
    if latest is None and changed:
        latest = observe_page(
            page,
            output_dir,
            "s%d-assert-fix-after" % (step_index + 1),
            tag=True,
        )
    return changed, latest


def _normalize_field_value(value):
    return re.sub(r"[\s,]", "", str(value or ""))


def fill_text_robust(locator, text):
    """Fill an input and self-correct numeric/currency widgets that mangle
    programmatic fill (e.g. 75.25 -> 7.525) by retrying with key-by-key typing."""
    locator.fill(text, timeout=6000)
    if not text:
        return
    try:
        actual = locator.input_value(timeout=1500)
    except Exception:
        return
    expected = _normalize_field_value(text)
    if _normalize_field_value(actual) == expected:
        return
    if not re.fullmatch(r"-?[0-9]+(?:\.?[0-9]+)?", str(text).strip()):
        return
    for _attempt in range(2):
        try:
            locator.click(timeout=3000)
            locator.fill("", timeout=3000)
            locator.press_sequentially(str(text), delay=45)
            locator.page.wait_for_timeout(220)
            actual = locator.input_value(timeout=1500)
            if _normalize_field_value(actual) == expected:
                return
        except Exception:
            try:
                locator.fill("", timeout=2000)
            except Exception:
                pass


def run_action_step(page, step, step_index, job, output_dir, state, max_actions_override=None, stop_on_navigation=False):
    """Execute one planned action step with an observe/decide/act loop."""
    max_actions = int(os.environ.get("RUNTIME_MAX_ACTIONS_PER_STEP") or 16)
    desc = str(step.get("description") or "")
    if any(token in desc for token in ("依次", "逐个", "逐一", "每个", "全部", "分别", "多个页面", "各页面")) or desc.count("、") >= 4:
        max_actions = max(max_actions, 22)
    max_actions = max(1, min(max_actions, 28))
    if max_actions_override:
        max_actions = max(1, min(int(max_actions_override), max_actions))
    history = []
    failures = []
    consecutive_failures = 0
    passed = False
    error = None
    step_actions = []
    last_obs = None
    previous_signature = None
    repeat_count = 0
    current_obs = None
    decision_failures = 0
    macro_tried = set()

    for decision_index in range(max_actions + 1):
        if decision_index >= max_actions:
            # Allow one final decision after the last action so the Agent can
            # report done when that action completed the step.
            pass
        if time.time() > state.get("deadline", float("inf")):
            error = "用例运行超过运行时预算（%ss）" % os.environ.get("RUNTIME_CASE_TIMEOUT_SEC", "720")
            break
        if state["total_actions"] >= state["max_total_actions"]:
            error = "超过本次用例的动作预算（%d）" % state["max_total_actions"]
            break
        if current_obs is not None:
            obs = current_obs
            current_obs = None
        else:
            obs = observe_page(
                page,
                output_dir,
                "s%d-obs-%d" % (step_index + 1, decision_index + 1),
                tag=True,
                save_screenshot=VISION_ENABLED,
            )
        last_obs = obs
        action_desc = substitute_text(desc, job)
        # Deterministic Lifecycle filter switch for steps that explicitly ask
        # to change the lifecycle filter (multi-select dropdowns need Reset +
        # option + Apply; letting the model toggle options wastes actions).
        if (
            not step.get("engine_internal")
            and is_list_page_url(page.url)
            and find_filter_input(page) is not None
            and re.search(r"(lifecycle|生命周期|状态筛选)", action_desc, re.I)
        ):
            desired_lifecycle = ""
            for candidate in ("Active", "Archived", "Deleted"):
                if re.search(r"\b" + candidate + r"\b", action_desc, re.I):
                    desired_lifecycle = candidate
                    break
            if desired_lifecycle and lifecycle_control(page) is not None:
                current_text = lifecycle_text(page)
                if not re.match(
                    r"^Lifecycle\s*:\s*" + desired_lifecycle + r"\s*$",
                    current_text,
                    re.I,
                ):
                    before_lifecycle = obs
                    if ensure_lifecycle(page, desired_lifecycle):
                        after_lifecycle = record_macro_action(
                            page,
                            step,
                            step_index,
                            job,
                            output_dir,
                            state,
                            "将列表 Lifecycle 筛选切换为 %s 并点击 Apply 应用" % desired_lifecycle,
                            "Lifecycle 筛选切换为 %s" % desired_lifecycle,
                            label="Lifecycle: %s" % desired_lifecycle,
                            before_snap=before_lifecycle,
                        )
                        current_obs = after_lifecycle
                        last_obs = after_lifecycle
                        step_actions.append("Lifecycle 筛选切换为 %s" % desired_lifecycle)
                        history.append("切换 Lifecycle 筛选为 %s（完成）" % desired_lifecycle)
                        passed = True
                        break
        # Generic deterministic fast-path for list cleanup steps: filter the
        # target record and use its row Actions -> Delete menu instead of
        # letting the model repeatedly toggle Lifecycle/Status filters.
        target_page = explicit_target_page(action_desc)
        if (
            not step.get("engine_internal")
            and re.search(r"(delete|remove|删除|移除)", action_desc, re.I)
            and (not target_page or page_name_matches_url(target_page, page.url))
            and is_list_page_url(page.url)
            and find_filter_input(page) is not None
        ):
            queries = extract_target_names(action_desc)
            if not queries:
                current_query = current_filter_value(page)
                if current_query:
                    queries = [current_query]
            deleted_now = False
            base_url_key = page.url.split("?")[0]
            for query in queries:
                macro_key = (base_url_key, query)
                if macro_key in macro_tried:
                    continue
                macro_tried.add(macro_key)
                before_macro = obs
                if delete_list_record(page, query):
                    after_macro = record_macro_action(
                        page,
                        step,
                        step_index,
                        job,
                        output_dir,
                        state,
                        "按目标记录名称过滤列表，并通过该行 Actions 菜单执行 Delete",
                        "删除列表记录 '%s'" % query,
                        label=query,
                        before_snap=before_macro,
                    )
                    current_obs = after_macro
                    last_obs = after_macro
                    step_actions.append("删除列表记录 '%s'" % query)
                    history.append("删除列表记录 '%s'（完成）" % query)
                    deleted_now = True
                    break
            if deleted_now:
                # Steps that say "delete X, then delete the Y from the ... page"
                # need a second list cleanup after navigating to that page.
                chained = re.search(
                    r"(?:then|and then|,\s*then|然后|再)\s+(?:delete|remove|删除).*?"
                    r"(?:from the\s+([A-Za-z][A-Za-z0-9 _-]{1,30})\s+page|"
                    r"在\s*([A-Za-z\u4e00-\u9fff][A-Za-z0-9 _\u4e00-\u9fff-]{1,30})\s*页)",
                    action_desc,
                    re.I | re.S,
                )
                if chained:
                    page_name = (chained.group(1) or chained.group(2) or "").strip()
                    chain_targets = extract_target_names(action_desc)
                    if page_name and chain_targets:
                        nav_link = None
                        try:
                            nav_link = _visibility_pick(
                                page.get_by_role(
                                    "link",
                                    name=re.compile(r"^\s*" + re.escape(page_name) + r"\s*$", re.I),
                                )
                            )
                        except Exception:
                            nav_link = None
                        if nav_link is None:
                            try:
                                nav_link = _visibility_pick(
                                    page.get_by_text(page_name, exact=True)
                                )
                            except Exception:
                                nav_link = None
                        if nav_link is not None:
                            before_chain = observe_page(
                                page,
                                output_dir,
                                "s%d-chain-before" % (step_index + 1),
                                tag=False,
                            )
                            try:
                                nav_link.click(timeout=6000)
                                settle_page(page, 1.6)
                                try:
                                    page.wait_for_load_state("networkidle", timeout=2200)
                                except Exception:
                                    pass
                            except Exception:
                                pass
                            chain_done = False
                            for query in chain_targets:
                                if delete_list_record(page, query):
                                    after_chain = record_macro_action(
                                        page,
                                        step,
                                        step_index,
                                        job,
                                        output_dir,
                                        state,
                                        "跳转到 %s 列表，过滤目标记录并通过 Actions 菜单删除" % page_name,
                                        "在 %s 页面删除列表记录 '%s'" % (page_name, query),
                                        label=query,
                                        before_snap=before_chain,
                                    )
                                    current_obs = after_chain
                                    last_obs = after_chain
                                    step_actions.append("在 %s 页面删除客户 '%s'" % (page_name, query))
                                    history.append("在 %s 页面删除列表记录 '%s'（完成）" % (page_name, query))
                                    chain_done = True
                                    break
                            if chain_done:
                                passed = True
                                break
                if state["total_actions"] >= state["max_total_actions"]:
                    error = "超过本次用例的动作预算（%d）" % state["max_total_actions"]
                    break
                continue
        prompt = build_action_prompt(job, step, step_index, obs, history, failures)
        try:
            decision = ask_json(
                ACTION_SYSTEM,
                prompt,
                image_path=obs.get("screenshotPath"),
                max_tokens=1200,
            )
        except Exception as exc:
            decision_failures += 1
            failures.append("运行时 Agent 决策失败，重新观察后重试：%s" % exc)
            if decision_failures >= 3:
                error = "运行时 Agent 决策失败：%s" % exc
                break
            time.sleep(0.8)
            continue
        decision_failures = 0
        action = str(decision.get("action") or "").strip().lower()
        thought = str(decision.get("thought") or "")
        if action == "done":
            passed = True
            break
        if decision_index >= max_actions:
            error = "步骤在 %d 个动作后仍未完成" % max_actions
            break
        if action not in {"click", "fill", "select", "press", "scroll", "goto", "back", "reload", "wait"}:
            failures.append("不支持的动作：%s" % action)
            history.append("REJECTED unsupported action %s" % action)
            consecutive_failures += 1
            if consecutive_failures >= 3:
                error = "Agent 连续给出不支持的动作：%s" % action
                break
            continue

        state["total_actions"] += 1
        action_seq = state["seq"] + 1
        before_snap = None
        after_snap = None
        locator = None
        target = {}
        hint = {}
        strategy = None
        match_count = 0
        box = None
        retry_attempt = 0
        ok = False
        action_error = None
        summary = action
        raw_target = decision.get("target") if isinstance(decision.get("target"), dict) else {}
        is_targeted = action in {"click", "fill", "select"} or (
            action == "press"
            and (
                decision.get("elementIndex") is not None
                or bool(raw_target.get("name") or raw_target.get("role") or raw_target.get("css"))
                or bool(decision.get("elementName") or decision.get("elementRole"))
            )
        )

        if is_targeted:
            hint = find_hint(obs, decision)
            target = build_target(decision, hint)
            summary = action_summary(action, target, hint, decision, job)
            # resolve + scroll + capture before snapshot
            for attempt in range(2):
                retry_attempt = attempt
                current_obs = obs
                if attempt > 0:
                    current_obs = observe_page(
                        page,
                        output_dir,
                        "s%d-retry-%d" % (step_index + 1, action_seq),
                        tag=True,
                        save_screenshot=VISION_ENABLED,
                    )
                    last_obs = current_obs
                locator, strategy, match_count, target, hint = resolve_locator(
                    page, decision, current_obs
                )
                if locator is None:
                    action_error = "未能在当前页面找到目标元素：%s" % (
                        target.get("name") or target.get("label") or decision.get("elementName") or ""
                    )
                    continue
                try:
                    locator.scroll_into_view_if_needed(timeout=3500)
                except Exception:
                    pass
                before_snap = observe_page(
                    page,
                    output_dir,
                    "s%d-a%d-%s-before" % (step_index + 1, action_seq, action),
                    tag=False,
                )
                box = locator_box(locator)
                try:
                    if action == "click":
                        try:
                            locator.click(timeout=6000)
                        except Exception:
                            if attempt > 0:
                                locator.click(timeout=4000, force=True)
                            else:
                                raise
                    elif action == "fill":
                        text = resolve_fill_text(
                            substitute_text(str(decision.get("text") or ""), job), job
                        )
                        fill_text_robust(locator, text)
                        try:
                            actual_value = locator.input_value(timeout=2000)
                            if text and not str(actual_value or "").strip():
                                raise RuntimeError("fill 未生效：输入框仍为空")
                        except RuntimeError:
                            raise
                        except Exception:
                            pass
                        field_name = str(hint.get("name") or "").lower()
                        field_placeholder = str(hint.get("placeholder") or "").lower()
                        if any(
                            token in field_name or token in field_placeholder
                            for token in ("filter", "search", "搜索", "过滤")
                        ):
                            page.wait_for_timeout(350)
                            try:
                                page.wait_for_load_state("networkidle", timeout=1500)
                            except Exception:
                                pass
                            settle_page(page, 2.5)
                            page.wait_for_timeout(250)
                        # Autocomplete/combobox fields that pick an existing
                        # record need an option click; pressing Enter alone
                        # often leaves the value unselected.
                        step_desc = str(step.get("description") or "").lower()
                        hint_name = str(hint.get("name") or hint.get("label") or "").lower()
                        selectable_field = any(
                            token in hint_name
                            for token in (
                                "client",
                                "customer",
                                "vendor",
                                "supplier",
                                "tax",
                                "payment",
                                "currency",
                                "country",
                                "category",
                                "account",
                                "contact",
                                "template",
                                "status",
                                "客户",
                                "供应商",
                                "税率",
                                "支付",
                                "币种",
                                "分类",
                            )
                        )
                        step_selects = any(
                            token in step_desc
                            for token in ("select", "choose", "选择", "选取", "pick")
                        )
                        option_match = False
                        if text:
                            for element in obs.get("elements") or []:
                                if str(element.get("role") or "").lower() != "option":
                                    continue
                                element_name = str(
                                    element.get("name") or element.get("label") or ""
                                )
                                if text.lower() in element_name.lower():
                                    option_match = True
                                    break
                        if str(hint.get("role") or "").lower() == "combobox" and (
                            step_selects or selectable_field or option_match
                        ):
                            try:
                                settle_page(page, 1.0)
                                pick_option(page, locator, text)
                            except Exception:
                                pass
                    elif action == "select":
                        option = str(
                            decision.get("option")
                            or decision.get("text")
                            or decision.get("value")
                            or ""
                        )
                        if not option:
                            raise RuntimeError("select 动作缺少 option")
                        selected = False
                        if locator_tag_name(locator) == "select":
                            try:
                                locator.select_option(label=option, timeout=8000)
                                selected = True
                            except Exception:
                                locator.select_option(value=option, timeout=8000)
                                selected = True
                        else:
                            selected = pick_option(page, locator, option)
                        if not selected:
                            raise RuntimeError("select 未找到可点击的选项：%s" % option)
                    elif action == "press":
                        key = str(decision.get("key") or "Enter")
                        if locator is not None:
                            locator.press(key, timeout=8000)
                        else:
                            page.keyboard.press(key)
                    ok = True
                    action_error = None
                    break
                except Exception as exc:
                    action_error = safe_text(str(exc), job)[:500]
                    if attempt == 0:
                        failures.append(
                            "%s 失败，刷新页面观察后重试：%s" % (summary, action_error)
                        )
                        continue
        else:
            # Non-target actions: capture current snapshot before the action.
            before_snap = observe_page(
                page,
                output_dir,
                "s%d-a%d-%s-before" % (step_index + 1, action_seq, action),
                tag=False,
            )
            try:
                if action == "goto":
                    url = resolve_goto_url(decision.get("url"), page.url, job)
                    if not url:
                        raise RuntimeError("goto 缺少 url")
                    page.goto(url, wait_until="domcontentloaded", timeout=30000)
                    summary = "打开 %s" % url
                elif action == "back":
                    page.go_back(wait_until="domcontentloaded", timeout=15000)
                elif action == "scroll":
                    delta = 700
                    try:
                        raw = decision.get("value") or decision.get("text")
                        if raw is not None:
                            delta = int(float(str(raw)))
                    except Exception:
                        pass
                    page.mouse.wheel(0, delta)
                elif action == "press":
                    key = str(decision.get("key") or "Enter")
                    page.keyboard.press(key)
                    summary = "按键 %s" % key
                elif action == "reload":
                    page.reload(wait_until="domcontentloaded", timeout=20000)
                    page.wait_for_timeout(1000)
                    summary = "刷新页面"
                elif action == "wait":
                    page.wait_for_timeout(800)
                ok = True
            except Exception as exc:
                action_error = safe_text(str(exc), job)[:500]
            retry_attempt = 0

        # Observe the resulting page (even for failed actions, to keep evidence).
        try:
            after_snap = observe_page(
                page,
                output_dir,
                "s%d-a%d-after" % (step_index + 1, action_seq),
                tag=True,
            )
            last_obs = after_snap
            current_obs = after_snap
        except Exception:
            after_snap = before_snap or obs

        if not before_snap:
            before_snap = obs
        try:
            for alert_text in (after_snap.get("alerts") or []) + (before_snap.get("alerts") or []):
                clean_alert = str(alert_text).strip()
                if clean_alert and clean_alert not in state["alerts"]:
                    state["alerts"].append(clean_alert)
                    state["alerts"] = state["alerts"][-20:]
        except Exception:
            pass

        before_url = before_snap.get("url")
        before_title = before_snap.get("title")
        after_url = after_snap.get("url")
        after_title = after_snap.get("title")
        signature = "%s|%s|%s" % (
            action,
            strategy or target.get("name") or target.get("href") or "",
            decision.get("text") or "",
        )
        if signature == previous_signature:
            repeat_count += 1
        else:
            repeat_count = 0
        previous_signature = signature
        if not ok:
            failures.append("%s 失败：%s" % (summary, action_error or "未知错误"))
            consecutive_failures += 1
        else:
            consecutive_failures = 0
            success_note = "完成"
            if action == "click" and after_url != before_url:
                success_note = "已跳转到新页面"
            history.append("%s（%s）" % (summary, success_note))
            if action == "goto":
                history.append("%s（%s）" % (summary, success_note))
            if repeat_count >= 1:
                failures.append(
                    "注意：你刚刚重复执行了同一动作且页面没有推进（%s）。如果目标已达成请返回 done；否则请换一个动作。" % summary
                )
            if repeat_count >= 2:
                error = "Agent 连续重复相同动作且页面未推进：%s" % summary

        # Record the action and page snapshots for exploration trace + replay.
        state["seq"] = action_seq
        meta = {
            "stepIndex": step_index,
            "stepDescription": substitute_text(step.get("description") or "", job),
            "stepType": step.get("type") or "action",
            "actionType": action,
            "phase": "action",
            "thought": thought,
            "locator": strategy or target.get("name") or "",
            "label": target.get("name") or hint.get("name") or "",
            "role": target.get("role") or hint.get("role") or "",
            "tag": hint.get("tag") or "",
            "name": target.get("name") or hint.get("name") or "",
            "placeholder": target.get("placeholder") or hint.get("placeholder") or "",
            "testId": target.get("testId") or hint.get("testId") or "",
            "href": target.get("href") or hint.get("href") or "",
            "matchCount": match_count,
            "box": box,
            "viewport": before_snap.get("viewport"),
            "beforeUrl": before_url,
            "beforeTitle": before_title,
            "afterUrl": after_url,
            "afterTitle": after_title,
            "beforeScreenshotPath": before_snap.get("screenshotPath"),
            "afterScreenshotPath": after_snap.get("screenshotPath"),
            "screenshotPath": before_snap.get("screenshotPath"),
            "status": "ok" if ok else "failed",
            "error": action_error,
            "retryAttempt": retry_attempt,
        }
        emit(
            {
                "type": "touch",
                "seq": action_seq,
                "stepIndex": step_index,
                "stepDescription": meta["stepDescription"],
                "stepType": meta["stepType"],
                "action": summary,
                "actionType": action,
                "thought": thought,
                "locator": strategy or target.get("name") or "",
                "box": box,
                "viewport": before_snap.get("viewport"),
                "beforeUrl": before_url,
                "beforeTitle": before_title,
                "afterUrl": after_url,
                "afterTitle": after_title,
                "beforeScreenshotPath": before_snap.get("screenshotPath"),
                "afterScreenshotPath": after_snap.get("screenshotPath"),
                "screenshotPath": before_snap.get("screenshotPath"),
                "pageUrl": after_url,
                "pageTitle": after_title,
                "elementMeta": meta,
                "retryAttempt": retry_attempt,
            }
        )
        grounding_action = {
            "step": step_index,
            "stepDescription": meta["stepDescription"],
            "op": action,
            "description": summary,
            "ok": ok,
            "skipped": False,
            "error": action_error,
            "note": thought,
            "beforeUrl": before_url,
            "beforeTitle": before_title,
            "afterUrl": after_url,
            "afterTitle": after_title,
            "beforeScreenshotPath": before_snap.get("screenshotPath"),
            "afterScreenshotPath": after_snap.get("screenshotPath"),
            "locator": strategy or target.get("name") or "",
            "box": box,
        }
        step_actions.append(summary if ok else "%s（失败）" % summary)
        emit(
            {
                "type": "grounding_update",
                "pagesAppend": [page_entry(before_snap), page_entry(after_snap)],
                "actionsAppend": [grounding_action],
                "activeIndex": step_index,
                "status": "running",
            }
        )
        if stop_on_navigation and ok and after_url != before_url:
            passed = True
            break
        if error and "连续重复相同动作" in error:
            break
        if consecutive_failures >= 3:
            error = "连续多个动作无法完成：%s" % (action_error or failures[-1] if failures else "")
            break

    if not passed and not error:
        error = "步骤在 %d 个动作后仍未完成" % max_actions
    return {
        "passed": passed,
        "error": error,
        "actualAction": "；".join(step_actions)[:2000],
        "obs": last_obs,
        "actions": step_actions,
    }


def analyze_failure(job, step, step_index, error, obs, history):
    try:
        prompt = "\n".join(
            [
                "CASE: %s" % (job.get("caseTitle") or job.get("caseKey") or ""),
                "STEP %d: %s" % (step_index + 1, substitute_text(step.get("description") or "", job)),
                "ERROR: %s" % error,
                "RECENT ACTIONS: " + " | ".join(history[-8:]),
                "",
                observation_text(obs, element_limit=60) if obs else "",
            ]
        )
        reply = ask_json(
            ANALYZE_SYSTEM,
            prompt,
            image_path=(obs or {}).get("screenshotPath"),
            max_tokens=900,
        )
        return {
            "error": str(reply.get("error") or error)[:1500],
            "cause": str(reply.get("cause") or "")[:1500],
            "fix": str(reply.get("fix") or "")[:1500],
            "classification": str(reply.get("classification") or "unknown"),
        }
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    global AGENT_SOUL
    job = json.load(sys.stdin)
    AGENT_SOUL = str(job.get("runtimeAgentSoul") or "").strip()
    output_dir = Path(job.get("outputDir") or ".")
    output_dir.mkdir(parents=True, exist_ok=True)
    steps = job.get("steps") or []
    base_url = str(job.get("baseUrl") or "").strip()
    entry_url = str(job.get("entryUrl") or base_url).strip()
    job["entryUrl"] = entry_url
    run_settings = job.get("runSettings") or {}
    device = str(run_settings.get("device") or "desktop").lower()
    viewports = {
        "desktop": {"width": 1920, "height": 1080},
        "laptop": {"width": 1440, "height": 900},
        "mobile": {"width": 390, "height": 844},
    }
    viewport = viewports.get(device, {"width": 1920, "height": 1080})
    locale = os.environ.get("PAGE_LOCALE") or "zh-CN"
    max_total_actions = int(os.environ.get("RUNTIME_MAX_TOTAL_ACTIONS") or 120)
    max_total_actions = max(5, min(max_total_actions, 240))
    case_timeout_sec = int(os.environ.get("RUNTIME_CASE_TIMEOUT_SEC") or 720)
    started = time.time()
    state = {
        "seq": 0,
        "total_actions": 0,
        "max_total_actions": max_total_actions,
        "deadline": started + max(30, case_timeout_sec),
        "alerts": [],
    }
    status = "passed"
    failure_signature = None
    failure_class = None
    failure_error = None
    failure_cause = None
    failure_fix = None
    grounding_started = now_iso()
    effective_base = base_url
    grounding_initialized = False
    video_dir = output_dir / "video"
    video_dir.mkdir(parents=True, exist_ok=True)
    video_path = None

    emit(
        {
            "type": "phase",
            "phase": "browser",
            "label": "启动运行时浏览器 Agent",
            "stepTotal": len(steps),
            "pageUrl": entry_url or base_url or None,
        }
    )
    emit({"type": "start", "executionId": job.get("executionId"), "caseResultId": job.get("caseResultId")})

    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                headless=True,
                args=[
                    "--window-size=%d,%d" % (viewport["width"], viewport["height"]),
                    "--disable-dev-shm-usage",
                ],
            )
            context_kwargs = {
                "viewport": viewport,
                "screen": viewport,
                "locale": locale,
                "record_video_dir": str(video_dir),
                "record_video_size": {
                    "width": 1280,
                    "height": 720,
                },
                "ignore_https_errors": True,
                "accept_downloads": False,
                "user_agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 ReintestRuntimeAgent/1.0",
            }
            storage_state = job.get("storageStatePath")
            if storage_state and Path(storage_state).is_file():
                context_kwargs["storage_state"] = storage_state
            context = browser.new_context(**context_kwargs)
            context.add_init_script(INIT_ALERT_SCRIPT)
            page = context.new_page()
            page.set_default_timeout(15000)

            def handle_dialog(dialog):
                try:
                    message = str(dialog.message or "")
                except Exception:
                    message = ""
                description = str(state.get("current_step_description") or "").lower()
                dismiss = any(
                    token in description
                    for token in ("取消", "拒绝", "关闭弹窗", "dismiss", "cancel", "reject")
                )
                try:
                    if dismiss:
                        dialog.dismiss()
                    else:
                        dialog.accept()
                except Exception:
                    pass
                if message:
                    alert_text = "DIALOG(%s): %s" % (getattr(dialog, "type", "alert"), message)
                    if alert_text not in state["alerts"]:
                        state["alerts"].append(alert_text)
                        state["alerts"] = state["alerts"][-20:]

            page.on("dialog", handle_dialog)

            emit(
                {
                    "type": "grounding_init",
                    "title": job.get("caseTitle") or job.get("caseKey") or "",
                    "steps": [
                        {
                            "index": i,
                            "type": step.get("type") or "action",
                            "description": substitute_text(step.get("description") or "", job),
                        }
                        for i, step in enumerate(steps)
                    ],
                    "status": "running",
                    "mode": "runtime",
                    "startedAt": grounding_started,
                    "finishedAt": None,
                    "activeIndex": 0,
                    "error": None,
                    "entryUrl": entry_url,
                    "effectiveBaseUrl": effective_base,
                    "grounding": {
                        "status": "running",
                        "mode": "runtime",
                        "title": job.get("caseTitle") or job.get("caseKey") or "",
                        "steps": [
                            {
                                "index": i,
                                "type": step.get("type") or "action",
                                "description": substitute_text(step.get("description") or "", job),
                            }
                            for i, step in enumerate(steps)
                        ],
                        "pages": [],
                        "actions": [],
                        "activeIndex": 0,
                        "startedAt": grounding_started,
                        "finishedAt": None,
                        "error": None,
                        "entryUrl": entry_url,
                        "effectiveBaseUrl": effective_base,
                    },
                }
            )

            grounding_initialized = True
            # Open the configured entry first (this may perform demo auto-login
            # and redirect to the app route). Retry transient network errors.
            if entry_url:
                last_nav_error = None
                for nav_attempt in range(3):
                    try:
                        page.goto(entry_url, wait_until="domcontentloaded", timeout=45000)
                        last_nav_error = None
                        break
                    except Exception as nav_error:
                        last_nav_error = nav_error
                        time.sleep(1.0 + nav_attempt)
                if last_nav_error is not None:
                    raise last_nav_error
                settle_page(page, 8.0)
            effective_base = compute_effective_base(base_url, page.url)
            initial_obs = observe_page(page, output_dir, "initial", tag=True)
            state["alerts"] = list(initial_obs.get("alerts") or [])
            initial_page = page_entry(initial_obs)
            initial_action = {
                "step": 0,
                "stepDescription": "打开入口页面",
                "op": "goto",
                "description": "打开 %s" % (entry_url or base_url),
                "ok": True,
                "skipped": False,
                "error": None,
                "note": "初始导航；实际页面：%s" % initial_obs.get("url"),
                "beforeUrl": entry_url,
                "beforeTitle": initial_obs.get("title"),
                "afterUrl": initial_obs.get("url"),
                "afterTitle": initial_obs.get("title"),
                "beforeScreenshotPath": initial_page.get("screenshotPath"),
                "afterScreenshotPath": initial_page.get("screenshotPath"),
                "locator": None,
                "box": None,
            }
            state["seq"] = 1
            emit(
                {
                    "type": "grounding_update",
                    "pagesAppend": [initial_page],
                    "actionsAppend": [initial_action],
                    "activeIndex": 0,
                    "status": "running",
                    "effectiveBaseUrl": effective_base,
                    "entryUrl": entry_url,
                }
            )
            initial_meta = {
                "stepIndex": None,
                "stepDescription": "打开入口页面",
                "stepType": "action",
                "actionType": "goto",
                "phase": "entry",
                "thought": "打开入口页面",
                "locator": "",
                "label": "",
                "box": None,
                "viewport": initial_obs.get("viewport"),
                "beforeUrl": entry_url,
                "beforeTitle": initial_obs.get("title"),
                "afterUrl": initial_obs.get("url"),
                "afterTitle": initial_obs.get("title"),
                "beforeScreenshotPath": initial_page.get("screenshotPath"),
                "afterScreenshotPath": initial_page.get("screenshotPath"),
                "screenshotPath": initial_page.get("screenshotPath"),
                "status": "ok",
                "error": None,
            }
            emit(
                {
                    "type": "touch",
                    "seq": 1,
                    "stepIndex": None,
                    "stepDescription": "打开入口页面",
                    "stepType": "action",
                    "action": "打开入口页面",
                    "actionType": "goto",
                    "thought": "打开入口页面",
                    "locator": "",
                    "box": None,
                    "viewport": initial_obs.get("viewport"),
                    "beforeUrl": entry_url,
                    "beforeTitle": initial_obs.get("title"),
                    "afterUrl": initial_obs.get("url"),
                    "afterTitle": initial_obs.get("title"),
                    "beforeScreenshotPath": initial_page.get("screenshotPath"),
                    "afterScreenshotPath": initial_page.get("screenshotPath"),
                    "screenshotPath": initial_page.get("screenshotPath"),
                    "pageUrl": initial_obs.get("url"),
                    "pageTitle": initial_obs.get("title"),
                    "elementMeta": initial_meta,
                }
            )
            last_obs = initial_obs

            for index, step in enumerate(steps):
                planned_type = "assertion" if step.get("type") == "assertion" else "action"
                description = substitute_text(step.get("description") or "", job)
                step_started = time.time()
                state["current_step_description"] = description
                emit(
                    {
                        "type": "step",
                        "phase": "start",
                        "stepIndex": index,
                        "plannedType": planned_type,
                        "description": description,
                        "status": "running",
                        "actualAction": description,
                        "pageUrl": last_obs.get("url") if last_obs else page.url,
                    }
                )
                if planned_type == "assertion":
                    passed, reason, obs = run_assertion(page, step, index, job, output_dir, state)
                    if not passed:
                        assertion_desc = substitute_text(
                            step.get("description") or "", job
                        )
                        # Deterministic prerequisite fixes first: persisted
                        # list filter state + cleanup deletes named records.
                        fixed, fixed_obs = deterministic_assertion_fix(
                            page,
                            step,
                            index,
                            job,
                            assertion_desc,
                            reason,
                            output_dir,
                            state,
                        )
                        if fixed_obs is not None:
                            obs = fixed_obs
                        if fixed:
                            passed, reason, obs = run_assertion(
                                page, step, index, job, output_dir, state
                            )
                    if not passed:
                        # TestSprite-style plans often express an expected
                        # outcome without spelling out the UI step that
                        # produces it ("A success message says the client was
                        # restored" / "is listed as an active client"). Give
                        # the runtime Agent one bounded preparation loop to
                        # perform only the minimal UI operation needed to
                        # reach the verification state.
                        prep_step = {
                            "type": "action",
                            "description": (
                                "为了验证断言『%s』（用例目标：%s），请根据当前页面判断是否还需要先完成"
                                "最少量的准备操作：例如断言要求某操作的成功提示但该操作还没执行（Restore、"
                                "Delete、Approve、Convert、Mark Paid），或需要切换列表过滤器/标签页/"
                                "跳转到另一个页面才能看到断言对象，就执行必要的点击/选择/导航动作。"
                                "如果断言是“成功提示说记录已被 restored/deleted/approved/converted/marked paid”"
                                "但运行期通知里还没有这条提示，且当前页面还存在可执行该操作的入口，请打开记录行的 "
                                "Actions 菜单点击对应操作（如 Restore/Approve/Delete），不能直接 done。"
                                "如果断言要求记录出现在 Active/活跃 或其他状态的列表中，而当前 Lifecycle/状态筛选"
                                "与断言不一致，请切换筛选到对应状态并点击 Apply/应用后再判定。"
                                "如果断言说记录“不再列出 / not listed / no records”且用例目标包含 "
                                "Cleanup/清理/删除/delete，而该记录仍在当前列表中，请先用列表顶部 Filter/Search "
                                "输入框输入断言中的记录名称并等待过滤到目标行，再点击该目标行的 Actions "
                                "菜单执行 Delete（出现确认弹窗要点 Yes/Confirm）后再判定；不要直接点击列表中"
                                "第一条记录的 Actions 按钮。"
                                "如果当前页面已经显示断言要检查的记录或字段（例如正在编辑该条费用/客户/发票详情），"
                                "即使某字段为空也不要点击侧边栏导航、View/Edit 等链接离开当前页面；直接返回 done 让断言按当前真实页面判定失败。"
                                "不要修改表单字段值来伪造断言要求的数据，不要重复已经完成的动作；"
                                "如果列表/详情仍在加载或看起来为空，可以先等待或刷新页面后再判断；"
                                "如果断言要求检查某条记录的行项目/税率/详情内容，而当前停留在列表页，"
                                "请先点击该记录的编号/名称链接打开详情或编辑页（必要时先按断言中的客户名/名称过滤列表）后再判定。"
                                "如果 Filter/Search 输入框已经填入了断言要求的关键字但列表还没显示结果，请先等待或刷新页面，"
                                "不要点击 Clear input 清空筛选框；"
                                "最多 6 个动作。如果当前页面已经处于可以验证的状态，立即返回 done。"
                            )
                            % (
                                assertion_desc,
                                substitute_text(job.get("caseGoal") or "", job),
                            ),
                        }
                        prep_step["engine_internal"] = True
                        prep = run_action_step(
                            page,
                            prep_step,
                            index,
                            job,
                            output_dir,
                            state,
                            max_actions_override=6,
                            stop_on_navigation=True,
                        )
                        if prep.get("obs"):
                            last_obs = prep.get("obs")
                        if prep.get("passed") or prep.get("actions"):
                            passed, reason, obs = run_assertion(
                                page, step, index, job, output_dir, state
                            )
                        if not passed:
                            fixed2, fixed_obs2 = deterministic_assertion_fix(
                                page,
                                step,
                                index,
                                job,
                                assertion_desc,
                                reason,
                                output_dir,
                                state,
                            )
                            if fixed_obs2 is not None:
                                obs = fixed_obs2
                            if fixed2:
                                passed, reason, obs = run_assertion(
                                    page, step, index, job, output_dir, state
                                )
                    last_obs = obs
                    action_seq = state["seq"] + 1
                    state["seq"] = action_seq
                    safe_reason = safe_text(reason, job)
                    state["total_actions"] += 1
                    summary = "断言%s：%s" % ("通过" if passed else "失败", safe_reason[:400])
                    meta = {
                        "stepIndex": index,
                        "stepDescription": description,
                        "stepType": "assertion",
                        "actionType": "assert",
                        "phase": "assertion",
                        "thought": safe_reason,
                        "assertion": True,
                        "status": "ok" if passed else "failed",
                        "viewport": obs.get("viewport"),
                        "box": None,
                        "locator": "",
                        "label": "",
                        "beforeUrl": obs.get("url"),
                        "beforeTitle": obs.get("title"),
                        "afterUrl": obs.get("url"),
                        "afterTitle": obs.get("title"),
                        "beforeScreenshotPath": obs.get("screenshotPath"),
                        "afterScreenshotPath": obs.get("screenshotPath"),
                        "screenshotPath": obs.get("screenshotPath"),
                    }
                    emit(
                        {
                            "type": "touch",
                            "seq": action_seq,
                            "stepIndex": index,
                            "stepDescription": description,
                            "stepType": "assertion",
                            "action": summary,
                            "actionType": "assert",
                            "thought": safe_reason,
                            "locator": "",
                            "box": None,
                            "viewport": obs.get("viewport"),
                            "beforeUrl": obs.get("url"),
                            "beforeTitle": obs.get("title"),
                            "afterUrl": obs.get("url"),
                            "afterTitle": obs.get("title"),
                            "beforeScreenshotPath": obs.get("screenshotPath"),
                            "afterScreenshotPath": obs.get("screenshotPath"),
                            "screenshotPath": obs.get("screenshotPath"),
                            "pageUrl": obs.get("url"),
                            "pageTitle": obs.get("title"),
                            "elementMeta": meta,
                        }
                    )
                    assert_page = page_entry(obs)
                    grounding_action = {
                        "step": index,
                        "stepDescription": description,
                        "op": "assert",
                        "description": summary,
                        "ok": passed,
                        "skipped": False,
                        "error": None if passed else safe_reason,
                        "note": "断言判定",
                        "beforeUrl": obs.get("url"),
                        "beforeTitle": obs.get("title"),
                        "afterUrl": obs.get("url"),
                        "afterTitle": obs.get("title"),
                        "beforeScreenshotPath": obs.get("screenshotPath"),
                        "afterScreenshotPath": obs.get("screenshotPath"),
                        "locator": None,
                        "box": None,
                    }
                    emit(
                        {
                            "type": "grounding_update",
                            "pagesAppend": [assert_page],
                            "actionsAppend": [grounding_action],
                            "activeIndex": index,
                            "status": "running",
                        }
                    )
                    emit(
                        {
                            "type": "step",
                            "phase": "end",
                            "stepIndex": index,
                            "plannedType": "assertion",
                            "description": description,
                            "status": "passed" if passed else "failed",
                            "actualAction": summary,
                            "durationMs": int((time.time() - step_started) * 1000),
                            "pageUrl": obs.get("url"),
                            "pageTitle": obs.get("title"),
                            "screenshotPath": obs.get("screenshotPath"),
                            "error": None if passed else safe_reason,
                        }
                    )
                    if not passed:
                        if status != "failed":
                            status = "failed"
                            failure_signature = "断言未通过：%s" % safe_reason[:200]
                            failure_class = (
                                "agent_error"
                                if safe_reason.startswith("断言判定失败")
                                else "test_fragility"
                            )
                            analysis = analyze_failure(job, step, index, safe_reason, obs, [safe_reason])
                            if analysis:
                                failure_error = safe_text(analysis["error"], job)
                                failure_cause = safe_text(analysis["cause"], job)
                                failure_fix = safe_text(analysis["fix"], job)
                                if analysis.get("classification") in {
                                    "product_defect",
                                    "test_fragility",
                                    "environment_issue",
                                    "agent_error",
                                }:
                                    failure_class = analysis["classification"]
                            else:
                                failure_error = safe_reason
                        # Continue remaining steps so post-failure cleanup
                        # (delete client/expense/quote, etc.) still runs,
                        # matching TestSprite run behavior. The case remains failed.
                else:
                    result = run_action_step(page, step, index, job, output_dir, state)
                    last_obs = result.get("obs") or last_obs
                    step_status = "passed" if result["passed"] else "failed"
                    emit(
                        {
                            "type": "step",
                            "phase": "end",
                            "stepIndex": index,
                            "plannedType": "action",
                            "description": description,
                            "status": step_status,
                            "actualAction": result.get("actualAction") or description,
                            "durationMs": int((time.time() - step_started) * 1000),
                            "pageUrl": (last_obs or {}).get("url") if last_obs else page.url,
                            "pageTitle": (last_obs or {}).get("title") if last_obs else page.title(),
                            "screenshotPath": (last_obs or {}).get("screenshotPath") if last_obs else None,
                            "error": result.get("error"),
                        }
                    )
                    if not result["passed"]:
                        if status != "failed":
                            status = "failed"
                            failure_signature = (result.get("error") or "步骤未完成")[:200]
                            error_text = str(result.get("error") or "")
                            lowered = error_text.lower()
                            if any(
                                token in lowered
                                for token in ("net::err", "connection", "timeout during navigation", "err_name")
                            ):
                                failure_class = "environment_issue"
                            else:
                                failure_class = "agent_error"
                            analysis = analyze_failure(
                                job,
                                step,
                                index,
                                error_text,
                                last_obs,
                                result.get("actions") or [],
                            )
                            if analysis:
                                failure_error = safe_text(analysis["error"], job)
                                failure_cause = safe_text(analysis["cause"], job)
                                failure_fix = safe_text(analysis["fix"], job)
                                if analysis.get("classification") in {
                                    "product_defect",
                                    "test_fragility",
                                    "environment_issue",
                                    "agent_error",
                                }:
                                    failure_class = analysis["classification"]
                            else:
                                failure_error = error_text[:1500]
                        break

            emit(
                {
                    "type": "grounding_update",
                    "pagesAppend": [],
                    "actionsAppend": [],
                    "activeIndex": max(0, len(steps) - 1),
                    "status": "done" if status == "passed" else "error",
                    "finishedAt": now_iso(),
                    "error": failure_signature if status == "failed" else None,
                }
            )
            try:
                page.screenshot(path=str(output_dir / "final.png"), type="png", full_page=False)
            except Exception:
                pass
            context.close()
            browser.close()
            try:
                candidates = sorted(
                    video_dir.glob("*.webm"),
                    key=lambda item: item.stat().st_size,
                    reverse=True,
                )
                for candidate in candidates:
                    if candidate.stat().st_size > 0:
                        video_path = str(candidate)
                        break
            except Exception:
                video_path = None
    except Exception as exc:
        status = "failed"
        failure_signature = safe_text(str(exc), job)[:500]
        failure_class = "environment_issue" if "net::err" in failure_signature.lower() else "agent_error"
        failure_error = failure_signature
        if grounding_initialized:
            emit(
                {
                    "type": "grounding_update",
                    "pagesAppend": [],
                    "actionsAppend": [],
                    "activeIndex": 0,
                    "status": "error",
                    "finishedAt": now_iso(),
                    "error": failure_signature,
                }
            )
        traceback.print_exc(file=sys.stderr)

    finish = {
        "type": "finish",
        "status": status,
        "failureSignature": failure_signature,
        "failureClass": failure_class if status == "failed" else None,
        "failureError": failure_error if status == "failed" else None,
        "failureCause": failure_cause if status == "failed" else None,
        "failureFixPrompt": failure_fix if status == "failed" else None,
        "durationMs": int((time.time() - started) * 1000),
        "videoPath": video_path,
    }
    emit(finish)


def compute_effective_base(configured, final_url):
    configured = str(configured or "").strip()
    if not configured:
        return configured
    try:
        base = urlparse(configured)
        final = urlparse(final_url)
        base_path = base.path.rstrip("/")
        if base_path and not final.path.startswith(base_path):
            return final.scheme + "://" + final.netloc + "/"
        return configured
    except Exception:
        return configured


if __name__ == "__main__":
    main()
