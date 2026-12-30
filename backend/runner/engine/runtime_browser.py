"""Browser Use browser wrapper and CDP evidence collector for runtime cases."""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

from browser_use import Browser
from browser_use.domains import DomainRules

from runtime_config import VIEWPORT, _VIDEO_FRAMES
from runtime_utils import (
    emit,
    now_iso,
    quoted_values,
    save_b64_image,
    substitute_text,
)

class _TraceDomains(DomainRules):
    def __bool__(self) -> bool:
        return True

    def blocked(self, url: str) -> str | None:
        return None

    def prompt(self, browser_blocks: bool = True) -> str:
        return ""


class ReintestBrowser(Browser):
    """Browser Use Browser with a custom env trace path and after-cell CDP hook."""

    def __init__(self, *args: Any, trace_path: Path, trace_callback: Any, redact_hashes: list[str] | None = None, entry_url: str = "", **kwargs: Any):
        super().__init__(*args, **kwargs)
        self._trace_path = str(trace_path)
        self._redact_hashes = ",".join(redact_hashes or [])
        self._entry_url = entry_url or ""
        self._empty_domains = self.domains
        self._trace_domains = _TraceDomains()
        self._trace_callback = trace_callback

    async def start(self) -> dict[str, str]:
        # Keep domain rules falsy during internal start (no host restrictions),
        # then expose a truthy placeholder so browser-use passes after_cell to
        # the persistent REPL.
        self.domains = self._empty_domains
        env = await super().start()
        env["REINTEST_BU_TRACE"] = self._trace_path
        if self._entry_url:
            env["REINTEST_ENTRY_URL"] = self._entry_url
        if self._redact_hashes:
            env["REINTEST_REDACT_HASHES"] = self._redact_hashes
        self.domains = self._trace_domains
        if self._trace_callback is not None:
            self.after_cell = self._trace_callback
        return env


ALERT_JS = r"""(() => {
  if (window.__reintestAlertObserver) return;
  const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const SEL = '[role="alert"],[role="status"],[aria-live="assertive"],[aria-live="polite"],[class*="toast" i],[class*="notification" i]';
  const seen = Array.isArray(window.__reintest_seen_alerts) ? window.__reintest_seen_alerts : [];
  window.__reintest_seen_alerts = seen;
  const record = (el) => {
    try {
      if (!el || !el.matches) return;
      const text = clean(el.innerText || el.textContent);
      if (!text || text.length < 4 || text.length > 500) return;
      if (!seen.includes(text)) {
        seen.push(text);
        if (seen.length > 30) seen.splice(0, seen.length - 30);
      }
    } catch (e) {}
  };
  const scan = (node) => {
    try {
      if (!node || node.nodeType !== 1) return;
      if (node.matches && node.matches(SEL)) record(node);
      if (node.querySelectorAll) node.querySelectorAll(SEL).forEach(record);
    } catch (e) {}
  };
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'childList') {
        mutation.addedNodes.forEach(scan);
      } else if (mutation.type === 'characterData' && mutation.target.parentElement) {
        scan(mutation.target.parentElement);
      }
    }
  });
  observer.observe(document.documentElement || document, { subtree: true, childList: true, characterData: true });
  scan(document.body);
  window.__reintestAlertObserver = observer;
})()"""


OBSERVE_JS = r"""(() => {
  const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const st = window.getComputedStyle(el);
    if (r.width < 1 || r.height < 1) return false;
    if (st.visibility === 'hidden' || st.display === 'none') return false;
    if (parseFloat(st.opacity || '1') <= 0.01) return false;
    return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
  };
  const nameOf = (el) => {
    let name = el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '';
    if (!name && el.labels && el.labels.length) name = el.labels[0].innerText || '';
    if (!name) {
      const id = el.getAttribute('id');
      if (id) {
        const lab = document.querySelector('label[for="' + CSS.escape(id) + '"]');
        if (lab) name = lab.innerText || '';
      }
    }
    if (!name) name = el.getAttribute('alt') || el.innerText || el.value || '';
    return clean(name).slice(0, 180);
  };
  const nodes = Array.from(document.querySelectorAll(
    'a,button,input,select,textarea,summary,[role],[tabindex],[contenteditable="true"],[onclick]'
  ));
  const elements = [];
  let idx = 0;
  for (const el of nodes) {
    try {
      if (!visible(el)) continue;
      const tag = (el.tagName || '').toLowerCase();
      const type = String(el.getAttribute('type') || '').toLowerCase();
      if (tag === 'input' && type === 'hidden') continue;
      const role = el.getAttribute('role') || (
        tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag === 'select' ? 'combobox' :
        tag === 'textarea' ? 'textbox' : tag === 'input' ? (type === 'checkbox' ? 'checkbox' : type === 'radio' ? 'radio' : 'textbox') : ''
      );
      const r = el.getBoundingClientRect();
      if (r.width < 6 || r.height < 6) continue;
      elements.push({
        i: idx++,
        tag,
        role,
        name: nameOf(el),
        label: clean(el.getAttribute('aria-label') || '').slice(0, 160),
        placeholder: clean(el.getAttribute('placeholder') || '').slice(0, 160),
        testId: clean(el.getAttribute('data-testid') || el.getAttribute('data-test-id') || '').slice(0, 120),
        dataTest: clean(el.getAttribute('data-test') || '').slice(0, 120),
        id: clean(el.id || '').slice(0, 120),
        nameAttr: clean(el.getAttribute('name') || '').slice(0, 120),
        type,
        href: String(el.getAttribute('href') || '').slice(0, 300),
        disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
        checked: !!el.checked || el.getAttribute('aria-checked') === 'true',
        box: {x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10},
        inViewport: true
      });
      if (elements.length >= 260) break;
    } catch (e) {}
  }
  const alerts = [];
  for (const text of (Array.isArray(window.__reintest_seen_alerts) ? window.__reintest_seen_alerts : [])) {
    const cleanText = clean(text);
    if (cleanText && cleanText.length >= 4 && !alerts.includes(cleanText)) alerts.push(cleanText.slice(0, 300));
  }
  for (const el of document.querySelectorAll('[role="alert"],[role="status"],[aria-live="assertive"],[aria-live="polite"],[class*="toast" i],[class*="notification" i]')) {
    const text = clean(el.innerText || el.textContent);
    if (text && text.length >= 4 && !alerts.includes(text)) alerts.push(text.slice(0, 300));
  }
  const bodyText = clean(document.body ? document.body.innerText : '');
  let spinner = false;
  for (const el of document.querySelectorAll('[role="progressbar"],[aria-busy="true"],.animate-spin,[class*="animate-spin"],[class*="spinner"],[class*="Spinner"]')) {
    if (visible(el)) { spinner = true; break; }
  }
  return JSON.stringify({
    url: String(location.href || '').split('#')[0],
    title: document.title || '',
    textLen: bodyText.length,
    isLoading: spinner,
    loadingText: /\bloading\b|加载中|正在加载|please wait/i.test(bodyText.slice(0, 400)),
    alerts,
    elements
  });
})()"""


LINE_ITEM_DESC_JS = """(() => {
  const names = __NAMES__;
  const norm = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const st = window.getComputedStyle(el);
    return r.width > 2 && r.height > 2 && st.visibility !== 'hidden' && st.display !== 'none' &&
      parseFloat(st.opacity || '1') > 0.01 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const fieldValue = (el) => norm(el.value !== undefined ? el.value : (el.innerText || el.textContent || ''));
  const bodyText = norm(document.body ? document.body.innerText : '').toLowerCase();
  const editable = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, [contenteditable="true"]')).filter(visible);
  const values = editable.map(fieldValue);
  const lowered = names.map((n) => norm(n).toLowerCase()).filter(Boolean);
  const itemShown = lowered.some((n) => bodyText.includes(n) || values.some((v) => v.toLowerCase().includes(n)));
  if (!itemShown) return JSON.stringify({itemShown: false, fieldCount: 0, descriptionEmpty: false});
  const headers = Array.from(document.querySelectorAll('th, [role="columnheader"], label, span, div, p'))
    .filter((el) => el.children.length === 0 && /^(description|描述)$/i.test(norm(el.innerText || el.textContent)) && visible(el));
  const fields = [];
  for (const header of headers) {
    const hb = header.getBoundingClientRect();
    for (const field of editable) {
      const r = field.getBoundingClientRect();
      if (r.left >= hb.left - 40 && r.left <= hb.right + 80 && r.top >= hb.top - 12 && r.top <= hb.bottom + 180 && !fields.includes(field)) fields.push(field);
    }
  }
  if (!fields.length) {
    for (const field of editable) {
      const meta = [field.getAttribute('aria-label'), field.getAttribute('placeholder'), field.getAttribute('name'), field.id].join(' ');
      if (/description|描述/i.test(meta)) fields.push(field);
    }
  }
  if (!fields.length) {
    const textareas = editable.filter((field) => field.tagName === 'TEXTAREA');
    if (textareas.length === 1 && /description|描述/i.test(bodyText)) fields.push(textareas[0]);
  }
  if (!fields.length) return JSON.stringify({itemShown: true, fieldCount: 0, descriptionEmpty: false});
  return JSON.stringify({itemShown: true, fieldCount: fields.length, descriptionEmpty: fields.every((f) => !fieldValue(f))});
})()"""


def line_item_description_guard(browser: Any, description: str, debug_path: Path | None = None) -> str | None:
    def _debug(payload: str) -> None:
        if os.environ.get("RUNTIME_DEBUG_AGENT") == "1" and debug_path is not None:
            try:
                with open(debug_path, "a", encoding="utf-8") as fh:
                    fh.write(payload + "\n")
            except Exception:
                pass
    text = str(description or "")
    _debug("guard text=%s" % text[:300])
    if not re.search(r"line[\s-]*item", text, re.I):
        return None
    names = []
    for value in quoted_values(text):
        if re.fullmatch(r"[\d\s.,:$€¥%/-]+", value):
            continue
        if re.search(r"^(success|successfully|created|deleted|updated|approved|converted|saved)\b", value, re.I):
            continue
        if re.search(r"tax|vat|discount|amount|total|unit cost|quantity|description|描述|单价|数量|金额", value, re.I):
            continue
        names.append(value)
    _debug("guard names=%s" % json.dumps(names, ensure_ascii=False))
    if not names:
        return None
    try:
        expression = LINE_ITEM_DESC_JS.replace("__NAMES__", json.dumps(names, ensure_ascii=False))
        response = browser._cdp()("Runtime.evaluate", expression=expression, returnByValue=True)
        raw = response.get("result", {}).get("value")
        result = json.loads(raw) if isinstance(raw, str) and raw else {}
        _debug("guard result=%s" % json.dumps(result, ensure_ascii=False)[:500])
    except Exception as exc:
        _debug("guard error=%r" % (exc,))
        return None
    if isinstance(result, dict) and result.get("itemShown") and result.get("fieldCount", 0) > 0 and result.get("descriptionEmpty"):
        return (
            "断言要求 line item 为 \"%s\"，但页面该行项目的 Description（描述）字段为空，仅 Item 字段显示了名称；行项目描述缺失，断言不成立。"
            % names[0]
        )
    return None


def action_evidence_missing(collector: Any, description: str, job: dict[str, Any]) -> list[str]:
    """Generic post-action evidence check: every explicit quoted value and numeric
    value mentioned in the step description should be present in page text or
    form field values. Missing values indicate the action was only partially done."""
    if collector is None:
        return []
    if re.search(r"\b(delete|remove|purge|cleanup)\b|删除|清理", str(description or ""), re.I):
        # 删除/清理步骤完成后，目标名称/数值本应从页面消失，不应再要求它们仍可见。
        return []
    from decimal import Decimal

    def norm_num(value: str) -> str | None:
        try:
            return str(Decimal(value).normalize())
        except Exception:
            return None

    desc_text = substitute_text(description or "", job)
    quoted_tokens = [str(t) for t in quoted_values(description) if len(str(t).strip()) >= 2]
    numeric_tokens = [m.group(1) for m in re.finditer(r"(?<![A-Za-z0-9_.-])(\d+(?:[.,]\d+)?)(?![A-Za-z0-9_.-])", desc_text)]

    for attempt in range(2):
        try:
            expr = r"""(() => {
              const vals = [...document.querySelectorAll('input:not([type="hidden"]),textarea,select')].filter(el => {
                const r = el.getBoundingClientRect();
                const st = getComputedStyle(el);
                return r.width > 2 && r.height > 2 && st.display !== 'none' && st.visibility !== 'hidden';
              }).map(el => {
                if (el.tagName === 'SELECT') return [...el.selectedOptions].map(o => o.textContent || '').join(' ');
                return el.value || '';
              });
              return JSON.stringify({text: document.body ? document.body.innerText.slice(0, 20000) : '', vals: vals.slice(0, 600)});
            })()"""
            resp = collector.cdp("Runtime.evaluate", expression=expr, returnByValue=True)
            raw = resp.get("result", {}).get("value")
            data = json.loads(raw) if isinstance(raw, str) and raw else {}
        except Exception:
            data = {}
        hay_raw = str(data.get("text") or "") + "\n" + "\n".join(str(v) for v in (data.get("vals") or []))
        hay = re.sub(r"\s+", " ", hay_raw).lower()
        if not hay:
            if attempt == 0:
                time.sleep(0.8)
                continue
            return []
        missing: list[str] = []
        for token in quoted_tokens:
            needle = re.sub(r"\s+", " ", token).strip().lower()
            if needle not in hay:
                missing.append(token)
        # 开关/复选框状态核对（如 switch Send Email off）
        for m in re.finditer(r"switch(?:es)?\s+([A-Za-z][A-Za-z0-9 /-]{1,30}?)\s+(on|off)", description or "", re.I):
            sw_label = m.group(1).strip()
            want_on = m.group(2).lower() == "on"
            try:
                sw_expr = """(() => {
                  const label = %s;
                  const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase().replace(/[:：*＊]+/g, '').trim();
                  const target = norm(label);
                  const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
                    return r.width > 3 && r.height > 3 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01; };
                  const labs = [...document.querySelectorAll('label,span,div,p,dt')].filter(el => {
                    if (!vis(el)) return false; const tag = el.tagName.toLowerCase();
                    if (!['label','dt'].includes(tag) && el.children.length > 0) return false;
                    return norm(el.innerText || el.textContent) === target;
                  });
                  const controls = [...document.querySelectorAll('[role="switch"],input[type="checkbox"],[role="checkbox"],button[aria-checked]')].filter(vis);
                  for (const lab of labs) {
                    const lr = lab.getBoundingClientRect(), ly = lr.top + lr.height/2;
                    for (const c of controls) {
                      const cr = c.getBoundingClientRect(), cy = cr.top + cr.height/2;
                      if (Math.abs(cy - ly) <= 55 && cr.left >= lr.left - 120 && cr.left <= lr.right + 600) {
                        return !!(c.checked || c.getAttribute('aria-checked') === 'true') ? '1' : '0';
                      }
                    }
                  }
                  return '';
                })()""" % json.dumps(sw_label)
                sw_resp = collector.cdp("Runtime.evaluate", expression=sw_expr, returnByValue=True)
                sw_val = str(sw_resp.get("result", {}).get("value") or "")
                if sw_val in ("0", "1") and (sw_val == "1") != want_on:
                    missing.append(sw_label + "开关")
            except Exception:
                pass
        page_nums: set[str] = set()
        for m in re.finditer(r"\d+(?:[.,]\d+)?", hay_raw):
            raw_num = m.group(0)
            for variant in (raw_num.replace(",", ""), raw_num.replace(",", ".")):
                n = norm_num(variant)
                if n is not None:
                    page_nums.add(n)
        for raw_num in numeric_tokens:
            if raw_num in missing:
                continue
            if len(raw_num) >= 12:
                if raw_num.lower() not in hay:
                    missing.append(raw_num)
                continue
            n = norm_num(raw_num.replace(",", ""))
            if n is not None and n not in page_nums:
                missing.append(raw_num)
        out: list[str] = []
        for item in missing:
            if item not in out:
                out.append(item)
        if not out:
            return []
        if attempt == 0:
            time.sleep(0.8)
            continue
        return out[:8]
    return []


def _cdp_same_site(value: Any) -> str | None:
    raw = str(value or "").strip().lower()
    if not raw:
        return None
    if raw in ("strict", "lax", "none"):
        return raw.capitalize()
    if raw == "no_restriction":
        return "None"
    return None


def _cookie_to_cdp(cookie: dict[str, Any]) -> dict[str, Any] | None:
    name = str(cookie.get("name") or "").strip()
    if not name:
        return None
    item: dict[str, Any] = {
        "name": name,
        "value": "" if cookie.get("value") is None else str(cookie.get("value")),
    }
    url = str(cookie.get("url") or "").strip()
    domain = str(cookie.get("domain") or "").strip()
    if url:
        item["url"] = url
    elif domain:
        item["domain"] = domain
        item["path"] = str(cookie.get("path") or "/")
    else:
        return None
    if "secure" in cookie:
        item["secure"] = bool(cookie.get("secure"))
    if "httpOnly" in cookie:
        item["httpOnly"] = bool(cookie.get("httpOnly"))
    same_site = _cdp_same_site(cookie.get("sameSite"))
    if same_site:
        item["sameSite"] = same_site
    expires = cookie.get("expires")
    if isinstance(expires, (int, float)) and not isinstance(expires, bool) and expires > 0:
        item["expires"] = expires
    return item


def _wait_document_ready(collector: Any, timeout: float = 3.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            resp = collector.cdp("Runtime.evaluate", expression="document.readyState", returnByValue=True)
            if str(resp.get("result", {}).get("value") or "") in ("interactive", "complete"):
                return
        except Exception:
            pass
        time.sleep(0.15)


def apply_storage_state(collector: Any, storage_state_path: Any) -> None:
    """Inject a Playwright storageState file into the Browser Use browser via CDP.

    Browser Use 1.0's Browser has no storage_state kwarg, so cookies are set
    through Network.setCookies (falling back to Storage.setCookies) and
    localStorage entries are seeded by visiting each origin once.
    """
    path = str(storage_state_path or "").strip()
    if not path:
        return
    try:
        with open(path, "r", encoding="utf-8") as fh:
            state = json.load(fh)
    except Exception as exc:
        print("[storage-state] failed to read %s: %r" % (path, exc), file=sys.stderr, flush=True)
        return
    if not isinstance(state, dict):
        return
    raw_cookies = state.get("cookies") or []
    cdp_cookies = [
        converted
        for converted in (
            _cookie_to_cdp(cookie) for cookie in raw_cookies if isinstance(cookie, dict)
        )
        if converted
    ]
    if cdp_cookies:
        injected = False
        try:
            collector.cdp("Network.setCookies", cookies=cdp_cookies)
            injected = True
        except Exception as exc:
            print("[storage-state] Network.setCookies failed: %r" % (exc,), file=sys.stderr, flush=True)
        if not injected:
            try:
                collector.cdp("Storage.setCookies", cookies=cdp_cookies)
            except Exception as exc:
                print("[storage-state] Storage.setCookies failed: %r" % (exc,), file=sys.stderr, flush=True)
    origins = state.get("origins") or []
    for origin in origins:
        if not isinstance(origin, dict):
            continue
        origin_url = str(origin.get("origin") or "").strip().rstrip("/")
        items = origin.get("localStorage") or []
        if not origin_url or not items:
            continue
        try:
            collector.cdp("Page.navigate", url=origin_url + "/")
            _wait_document_ready(collector)
            statements: list[str] = []
            for entry in items:
                if not isinstance(entry, dict):
                    continue
                key = entry.get("name")
                if key is None:
                    continue
                value = entry.get("value")
                statements.append(
                    "try{window.localStorage.setItem(%s,%s)}catch(e){}"
                    % (
                        json.dumps(str(key), ensure_ascii=False),
                        json.dumps("" if value is None else str(value), ensure_ascii=False),
                    )
                )
            if statements:
                collector.cdp(
                    "Runtime.evaluate",
                    expression="(()=>{%s})()" % ";".join(statements),
                    returnByValue=True,
                )
        except Exception as exc:
            print(
                "[storage-state] localStorage injection failed for %s: %r" % (origin_url, exc),
                file=sys.stderr,
                flush=True,
            )


class EvidenceCollector:
    def __init__(self, *, browser: Browser, output_dir: Path, job: dict[str, Any], step_index: int, trace_path: Path):
        self.browser = browser
        self.output_dir = output_dir
        self.job = job
        self.step_index = step_index
        self.trace_path = trace_path
        self.trace_offset = 0
        self.last_page: dict[str, Any] | None = None
        self.current_url = ""
        self.current_title = ""
        self.last_screenshot: str | None = None
        self.cell_count = 0
        self.alerts: list[str] = []
        self.seq = 0
        self.action_count = 0
        self._lock = asyncio.Lock()

    def cdp(self, method: str, **params: Any) -> dict[str, Any]:
        return self.browser._cdp()(method, **params)

    def _read_new_trace(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        if not self.trace_path.is_file():
            return items
        try:
            with self.trace_path.open("r", encoding="utf-8") as handle:
                handle.seek(self.trace_offset)
                for line in handle:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        value = json.loads(line)
                        if isinstance(value, dict):
                            items.append(value)
                    except Exception:
                        continue
                self.trace_offset = handle.tell()
        except Exception:
            pass
        return items

    def _wait_ready_sync(self, timeout: float = 8.0) -> dict[str, Any] | None:
        deadline = time.time() + timeout
        stable = 0
        last_key = None
        latest = None
        seen_alerts: list[str] = []
        while time.time() < deadline:
            time.sleep(0.2)
            try:
                self.cdp(
                    "Runtime.evaluate",
                    expression=ALERT_JS,
                    returnByValue=True,
                    awaitPromise=True,
                )
                response = self.cdp(
                    "Runtime.evaluate",
                    expression=OBSERVE_JS,
                    returnByValue=True,
                    awaitPromise=True,
                )
                raw = response.get("result", {}).get("value")
                data = json.loads(raw) if isinstance(raw, str) and raw else None
            except Exception:
                continue
            if not data:
                continue
            for note in data.get("alerts") or []:
                clean_note = str(note or "").strip()
                if clean_note and clean_note not in seen_alerts:
                    seen_alerts.append(clean_note)
            if seen_alerts:
                data["alerts"] = list(seen_alerts)
            latest = data
            url = str(data.get("url") or "")
            if not url or "about:blank" in url:
                continue
            busy = bool(data.get("isLoading")) or (bool(data.get("loadingText")) and int(data.get("textLen") or 0) < 80)
            text_len = int(data.get("textLen") or 0)
            element_count = len(data.get("elements") or [])
            ready = text_len > 20 and (element_count > 0 or text_len > 80) and not busy
            key = (url, text_len > 20, element_count > 0, busy)
            if ready and key == last_key:
                stable += 1
                if stable >= 2:
                    return latest
            else:
                stable = 0
            last_key = key
        return latest

    def capture_sync(self) -> dict[str, Any]:
        data = self._wait_ready_sync(8.0) or {}
        # 通用空白页恢复：SPA 路由/懒加载偶发白屏或停在 Processing 时自动刷新一次再等待。
        if (
            (not data or (int(data.get("textLen") or 0) <= 20 and len(data.get("elements") or []) == 0))
            and str(data.get("url") or self.current_url or "").startswith("http")
        ):
            try:
                self.cdp("Page.reload")
            except Exception:
                pass
            retried = self._wait_ready_sync(8.0) or {}
            if int(retried.get("textLen") or 0) > int(data.get("textLen") or 0) or len(retried.get("elements") or []) > len(data.get("elements") or []):
                data = retried
        shot = None
        try:
            response = self.cdp("Page.captureScreenshot", format="jpeg", quality=70)
            shot = save_b64_image(response.get("data"), self.output_dir / ("bu-s%d-c%d" % (self.step_index + 1, self.cell_count + 1)))
            if shot:
                _VIDEO_FRAMES.append(shot)
        except Exception:
            shot = None
        for text in data.get("alerts") or []:
            clean = str(text or "").strip()
            if clean and clean not in self.alerts:
                self.alerts.append(clean)
        self.alerts[:] = self.alerts[-20:]
        url = str(data.get("url") or self.current_url or "")
        title = str(data.get("title") or self.current_title or "")
        page = {
            "url": url,
            "title": title,
            "status": None,
            "screenshotPath": shot,
            "error": None,
            "at": now_iso(),
            "elementCount": len(data.get("elements") or []),
            "elements": data.get("elements") or [],
            "viewport": VIEWPORT,
        }
        return {
            "page": page,
            "shot": shot,
            "url": url,
            "title": title,
            "elements": data.get("elements") or [],
        }

    def _match_element(self, x: Any, y: Any, elements: list[dict[str, Any]]) -> dict[str, Any] | None:
        try:
            fx, fy = float(x), float(y)
        except Exception:
            return None
        best = None
        for element in elements:
            box = element.get("box") or {}
            try:
                bx, by = float(box.get("x", 0)), float(box.get("y", 0))
                bw, bh = float(box.get("width", 0)), float(box.get("height", 0))
            except Exception:
                continue
            if bx - 2 <= fx <= bx + bw + 2 and by - 2 <= fy <= by + bh + 2:
                area = max(1.0, bw * bh)
                if best is None or area < best[0]:
                    best = (area, element)
        return best[1] if best else None

    def _actions_from_trace(self, items: list[dict[str, Any]], after_state: dict[str, Any]) -> list[dict[str, Any]]:
        actions: list[dict[str, Any]] = []
        pending_mouse: dict[str, Any] | None = None
        raw_typed_len = 0
        semantic_clicks: list[tuple[float, float]] = []
        for item in items:
            if item.get("op") == "click":
                try:
                    semantic_clicks.append((float(item.get("x") or 0), float(item.get("y") or 0)))
                except Exception:
                    pass
        seen_gotos: set[str] = set()
        semantic_input_lens = [int(item.get("text_len") or 0) for item in items if item.get("op") == "input"]
        for item in items:
            op = str(item.get("op") or "")
            if op == "click":
                element = item.get("element")
                if not isinstance(element, dict):
                    element = self._match_element(item.get("x"), item.get("y"), after_state.get("elements") or [])
                actions.append({"type": "click", "element": element or {}, "x": item.get("x"), "y": item.get("y"), "ok": item.get("ok", True)})
            elif op == "input":
                element = item.get("element")
                if not isinstance(element, dict):
                    element = {}
                actions.append({"type": "fill", "element": element or {}, "text": str(item.get("text") or ""), "text_len": int(item.get("text_len") or 0), "selector": item.get("selector") or "", "ok": item.get("ok", True)})
            elif op == "press":
                actions.append({"type": "press", "key": item.get("key") or "", "element": item.get("element") or {}, "ok": item.get("ok", True)})
            elif op == "scroll":
                actions.append({"type": "scroll", "x": item.get("x"), "y": item.get("y"), "dy": item.get("dy"), "ok": item.get("ok", True)})
            elif op == "goto":
                url = str(item.get("url") or "")
                if url and url in seen_gotos:
                    continue
                seen_gotos.add(url)
                actions.append({"type": "goto", "url": url, "new_tab": bool(item.get("new_tab")), "ok": item.get("ok", True)})
            elif op == "reload":
                actions.append({"type": "reload", "ok": True})
            elif op == "js_action":
                actions.append({"type": str(item.get("kind") or "click"), "element": {}, "ok": True, "via": "js"})
            elif op == "raw_mouse":
                kind = item.get("type")
                if kind == "mousePressed":
                    pending_mouse = item
                elif kind == "mouseReleased" and pending_mouse is not None:
                    try:
                        mx, my = float(pending_mouse.get("x") or 0), float(pending_mouse.get("y") or 0)
                        duplicate = any(abs(mx - sx) <= 4 and abs(my - sy) <= 4 for sx, sy in semantic_clicks)
                    except Exception:
                        duplicate = False
                    if not duplicate:
                        actions.append({"type": "click", "x": pending_mouse.get("x"), "y": pending_mouse.get("y"), "element": {}, "ok": True})
                    pending_mouse = None
                elif kind == "mouseWheel":
                    actions.append({"type": "scroll", "x": item.get("x"), "y": item.get("y"), "dy": item.get("deltaY"), "ok": True})
            elif op == "raw_text":
                length = int(item.get("text_len") or 0)
                if length in semantic_input_lens:
                    continue
                raw_typed_len += length
                if raw_typed_len > 0:
                    actions.append({"type": "fill", "text": "", "text_len": raw_typed_len, "element": {}, "ok": True})
                    raw_typed_len = 0
        return actions

    def _summarize(self, action: dict[str, Any]) -> tuple[str, dict[str, Any], dict[str, Any] | None]:
        kind = str(action.get("type") or "")
        element = action.get("element") or {}
        role = str(element.get("role") or "")
        tag = str(element.get("tag") or "")
        name = str(element.get("name") or "")
        box = element.get("box") if isinstance(element.get("box"), dict) else None
        if kind == "click":
            label = "%s %s" % (role or tag or "元素", name)
            summary = "点击 %s" % label.strip()
            meta = {"role": role, "tag": tag, "name": name[:180], "label": element.get("label") or "", "ariaLabel": element.get("ariaLabel") or "", "labelText": element.get("labelText") or "", "placeholder": element.get("placeholder") or "", "testId": element.get("testId") or "", "href": element.get("href") or "", "id": element.get("id") or "", "nameAttr": element.get("nameAttr") or "", "inputType": element.get("type") or "", "matchCount": element.get("matchCount") or 1, "box": box}
            return summary.strip(), meta, box
        if kind == "fill":
            label = "%s %s" % (role or tag or "输入框", name)
            length = int(action.get("text_len") or 0)
            value_text = str(action.get("text") or "")
            if value_text and value_text != "***":
                summary = "填写 %s = %s" % (label.strip(), value_text[:160])
                meta_text = value_text[:200]
            else:
                summary = "填写 %s（%d 个字符）" % (label.strip(), length)
                meta_text = ""
            meta = {"role": role, "tag": tag, "name": name[:180], "label": element.get("label") or "", "ariaLabel": element.get("ariaLabel") or "", "labelText": element.get("labelText") or "", "placeholder": element.get("placeholder") or "", "testId": element.get("testId") or "", "id": element.get("id") or "", "nameAttr": element.get("nameAttr") or "", "inputType": element.get("type") or "", "matchCount": element.get("matchCount") or 1, "box": box, "textLength": length, "value": meta_text}
            return summary, meta, box
        if kind == "press":
            return ("按键 %s" % (action.get("key") or "")).strip(), {"key": action.get("key") or ""}, box
        if kind == "scroll":
            return "滚动页面", {"dy": action.get("dy")}, None
        if kind == "goto":
            return ("打开 %s" % (action.get("url") or "")).strip(), {"url": action.get("url") or ""}, None
        if kind == "reload":
            return "刷新页面", {}, None
        return kind or "操作", {}, box

    async def after_cell(self) -> tuple[list[str], int]:
        async with self._lock:
            try:
                await asyncio.to_thread(self._capture_once_sync)
            except Exception as exc:
                print("[browseruse] after_cell error: %s" % exc, file=sys.stderr, flush=True)
            return [], 0

    def _capture_once_sync(self) -> None:
        self.cell_count += 1
        state = self.capture_sync()
        page = state["page"]
        new_trace = self._read_new_trace()
        actions = self._actions_from_trace(new_trace, state)
        before_page = self.last_page or {
            "url": "",
            "title": "",
            "screenshotPath": None,
        }
        before_url = before_page.get("url") or self.current_url or page.get("url") or ""
        before_title = before_page.get("title") or self.current_title or page.get("title") or ""
        before_shot = before_page.get("screenshotPath") or self.last_screenshot
        after_url = page.get("url") or before_url
        after_title = page.get("title") or before_title
        after_shot = page.get("screenshotPath") or before_shot
        emit({"type": "grounding_update", "pagesAppend": [page], "actionsAppend": [], "activeIndex": self.step_index, "status": "running"})
        for action in actions:
            if not action.get("ok", True):
                continue
            summary, meta, box = self._summarize(action)
            self.seq += 1
            self.action_count += 1
            mapped = str(action.get("type") or "")
            emit(
                {
                    "type": "touch",
                    "seq": self.seq,
                    "stepIndex": self.step_index,
                    "stepDescription": self.job.get("_current_step_description") or "",
                    "stepType": "action",
                    "action": summary,
                    "actionType": mapped,
                    "thought": "执行页面操作",
                    "locator": meta.get("testId") or meta.get("name") or "",
                    "box": box,
                    "viewport": VIEWPORT,
                    "beforeUrl": before_url,
                    "beforeTitle": before_title,
                    "afterUrl": after_url,
                    "afterTitle": after_title,
                    "beforeScreenshotPath": before_shot,
                    "afterScreenshotPath": after_shot,
                    "screenshotPath": after_shot or before_shot,
                    "pageUrl": after_url,
                    "pageTitle": after_title,
                    "elementMeta": {
                        "stepIndex": self.step_index,
                        "stepDescription": self.job.get("_current_step_description") or "",
                        "stepType": "action",
                        "actionType": mapped,
                        "phase": "action",
                        "thought": "执行页面操作",
                        "locator": meta.get("testId") or meta.get("name") or "",
                        "box": box,
                        "viewport": VIEWPORT,
                        "status": "ok",
                        **meta,
                    },
                }
            )
            emit(
                {
                    "type": "grounding_update",
                    "pagesAppend": [],
                    "actionsAppend": [
                        {
                            "step": self.step_index,
                            "stepDescription": self.job.get("_current_step_description") or "",
                            "op": mapped,
                            "description": summary,
                            "ok": True,
                            "skipped": False,
                            "error": None,
                            "note": "页面操作",
                            "beforeUrl": before_url,
                            "beforeTitle": before_title,
                            "afterUrl": after_url,
                            "afterTitle": after_title,
                            "beforeScreenshotPath": before_shot,
                            "afterScreenshotPath": after_shot,
                            "locator": meta.get("testId") or meta.get("name") or None,
                            "box": box,
                        }
                    ],
                    "activeIndex": self.step_index,
                    "status": "running",
                }
            )
        self.last_page = page
        self.current_url = page.get("url") or self.current_url
        self.current_title = page.get("title") or self.current_title
        self.last_screenshot = page.get("screenshotPath") or self.last_screenshot
