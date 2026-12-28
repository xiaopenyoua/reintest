import json, os, re, time
from browser_harness import helpers as _H

_TRACE = os.environ.get("REINTEST_BU_TRACE") or r"__TRACE_PATH__"
_SUPPRESS = [0]
try:
    import hashlib as _hashlib
    _REDACT = set(x for x in (os.environ.get("REINTEST_REDACT_HASHES") or "").split(",") if x)
except Exception:
    _REDACT = set()

def _safe_text(text):
    try:
        raw = str(text or "")
        if not raw:
            return ""
        if _hashlib.sha256(raw.encode("utf-8")).hexdigest() in _REDACT:
            return "***"
        return raw
    except Exception:
        return ""

def _emit(ev):
    try:
        with open(_TRACE, "a", encoding="utf-8") as f:
            f.write(json.dumps(ev, ensure_ascii=False) + "\n")
    except Exception:
        pass

# Break deterministic read-only loops: if the model repeats the exact same js()
# observation with an identical result, change the returned text with a nudge.
_JS_SEEN = {}
_JS_RELOAD = {"last": 0.0, "count": 0}
_JS_STEP = {"marker": None}
_CLICK_CTX = {"editable": 0.0, "other": 0.0}
_OPTION_TRUST = [False]
_JS_READS = [0]
_JS_READ_LIMIT = 20
_ORIG_JS = _H.js
def _step_is_assertion():
    try:
        with open(_TRACE + ".kind", "r", encoding="utf-8") as f:
            return f.read().strip().lower() == "assertion"
    except Exception:
        return False
def _reset_loop_state_for_step():
    try:
        with open(_TRACE + ".step", "r", encoding="utf-8") as f:
            marker = f.read().strip()
        if marker and marker != _JS_STEP["marker"]:
            _JS_STEP["marker"] = marker
            _JS_SEEN.clear()
            _JS_RELOAD["last"] = 0.0
            _JS_RELOAD["count"] = 0
            _JS_READS[0] = 0
    except Exception:
        pass
def js(expression, target_id=None):
    _reset_loop_state_for_step()
    result = _ORIG_JS(expression, target_id=target_id)
    try:
        expr_text = str(expression or "")
        action_tokens = (".click(", "dispatchEvent", ".submit(", ".focus(", ".scrollIntoView(", "location.href", "location.reload")
        if any(tok in expr_text for tok in action_tokens):
            _JS_SEEN.clear()
            _JS_READS[0] = 0
            return result
        try:
            sig = expr_text + "\x00" + json.dumps(result, ensure_ascii=False, sort_keys=True, default=str)
        except Exception:
            sig = expr_text + "\x00" + repr(result)
        now = time.time()
        for old_sig in [k for k, v in _JS_SEEN.items() if now - v[1] > 120]:
            _JS_SEEN.pop(old_sig, None)
        if sig in _JS_SEEN:
            rec = _JS_SEEN[sig]
            rec[0] += 1
        else:
            rec = [1, now]
            _JS_SEEN[sig] = rec
        n, first = rec
        _JS_READS[0] += 1
        try:
            body_len = int(_ORIG_JS("document.body ? document.body.innerText.trim().length : 0") or 0)
        except Exception:
            body_len = 0
        if body_len <= 20 and _JS_READS[0] >= 2 and now - _JS_RELOAD["last"] >= 4.0 and _JS_RELOAD["count"] < 5:
            _JS_RELOAD["last"] = now
            _JS_RELOAD["count"] += 1
            entry_url = os.environ.get("REINTEST_ENTRY_URL") or ""
            reopened = False
            if _JS_RELOAD["count"] <= 2:
                try:
                    _H.cdp("Page.reload")
                except Exception:
                    try:
                        _ORIG_JS("location.reload()")
                    except Exception:
                        pass
            elif entry_url:
                try:
                    _H.goto_url(entry_url)
                    reopened = True
                except Exception:
                    try:
                        _H.cdp("Page.reload")
                    except Exception:
                        pass
            else:
                try:
                    _H.cdp("Page.reload")
                except Exception:
                    pass
            _JS_SEEN.clear()
            _JS_READS[0] = 0
            msg = "已重新打开入口地址" if reopened else "已自动刷新页面"
            return (str(result) + "\n[平台提醒] 页面正文为空/仍在加载，" + msg + "；请等待真实内容出现后再继续操作，不要重复读取空白页面。") if isinstance(result, str) else result
        if _step_is_assertion():
            return result
        if _JS_READS[0] >= _JS_READ_LIMIT and body_len > 20:
            try:
                with open(_TRACE + ".loop", "w", encoding="utf-8") as f:
                    f.write("reads:%d" % _JS_READS[0])
            except Exception:
                pass
        if n >= 3 and now - first >= 6.0 and body_len > 20:
            try:
                with open(_TRACE + ".loop", "w", encoding="utf-8") as f:
                    f.write(str(n))
            except Exception:
                pass
        if _JS_READS[0] >= 10 and body_len > 20:
            note = ("\n[平台提醒] 本步骤已连续进行 %d 次只读 js 查询。禁止继续读取 DOM/HTML；"
                    "请立即调用高级辅助函数执行操作：fill_field('字段/列头','值',index=行号)、fill_fields([...],index=行号)、"
                    "choose_option('字段','选项')、click_text('按钮/菜单')、save_menu_action('菜单项') 或 click_at_xy/type_text。"
                    % _JS_READS[0])
            return (str(result) + note) if isinstance(result, str) else result
        if n >= 2:
            note = ("\n[平台提醒] 相同的只读 js 查询已重复 %d 次且结果完全不变。禁止再次调用相同的只读查询；"
                    "如果页面仍在加载请等待页面出现真实内容后再操作；否则请立即基于上面已有结果执行真实交互"
                    "（click_at_xy/type_text/fill_field/click_text 等），如果当前步骤目标已达成或无法继续，"
                    "立即调用 finish(result='中文说明', success=true/false)。" % n)
            return (str(result) + note) if isinstance(result, str) else result
    except Exception:
        pass
    return result

def _elem_info_from_js(expr):
    try:
        raw = _H.js(expr)
        if isinstance(raw, str) and raw:
            return json.loads(raw)
        return raw if isinstance(raw, dict) else None
    except Exception:
        return None

_ELEM_JS = """(el) => {
  if (!el) return '';
  const t = el.closest('button,a,input,select,textarea,[role="button"],[role="link"],[role="tab"],[role="option"],[role="checkbox"],[role="combobox"],[role="menuitem"]') || el;
  const r = t.getBoundingClientRect();
  const attrs = t.attributes || {};
  let name = t.getAttribute('aria-label') || t.getAttribute('title') || t.getAttribute('placeholder') || '';
  if (!name && t.labels && t.labels.length) name = t.labels[0].innerText || '';
  if (!name) name = (t.innerText || t.value || '').trim();
  const tagName = (t.tagName || '').toLowerCase();
  const inputType = String(t.getAttribute('type') || '').toLowerCase();
  const inferredRole = tagName === 'a' ? 'link' : tagName === 'button' ? 'button' : tagName === 'select' ? 'combobox' :
    tagName === 'textarea' ? 'textbox' : tagName === 'input' ? (inputType === 'checkbox' ? 'checkbox' : inputType === 'radio' ? 'radio' : 'textbox') : '';
  const roleResolved = t.getAttribute('role') || inferredRole;
  const normName = String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const sameNamed = (el) => {
    try {
      const en = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '').trim() ||
        (el.labels && el.labels.length ? (el.labels[0].innerText || '').trim() : '') ||
        ((el.innerText || el.value || '')).replace(/\s+/g, ' ').trim();
      return en.toLowerCase() === normName;
    } catch (e) { return false; }
  };
  let matchCount = 1;
  try {
    if (normName) {
      const elRole = (el) => {
        const et = (el.tagName || '').toLowerCase();
        const etype = String(el.getAttribute('type') || '').toLowerCase();
        return el.getAttribute('role') || (et === 'a' ? 'link' : et === 'button' ? 'button' : et === 'select' ? 'combobox' :
          et === 'textarea' ? 'textbox' : et === 'input' ? (etype === 'checkbox' ? 'checkbox' : etype === 'radio' ? 'radio' : 'textbox') : '');
      };
      matchCount = Array.from(document.querySelectorAll('a,button,input,select,textarea,[role]')).filter((el) => {
        if (elRole(el) !== roleResolved) return false;
        const er = el.getBoundingClientRect();
        const st = window.getComputedStyle(el);
        if (er.width < 1 || er.height < 1 || st.display === 'none' || st.visibility === 'hidden') return false;
        return sameNamed(el);
      }).length || 1;
    }
  } catch (e) {}
  return JSON.stringify({
    tag: tagName,
    role: roleResolved,
    type: inputType,
    matchCount,
    name: String(name || '').replace(/\s+/g, ' ').trim().slice(0, 160),
    label: String(t.getAttribute('aria-label') || '').slice(0, 120),
    ariaLabel: String(t.getAttribute('aria-label') || '').slice(0, 120),
    labelText: String(t.labels && t.labels.length ? (t.labels[0].innerText || '') : '').replace(/\s+/g, ' ').trim().slice(0, 120),
    placeholder: String(t.getAttribute('placeholder') || '').slice(0, 120),
    testId: String(t.getAttribute('data-testid') || t.getAttribute('data-test-id') || '').slice(0, 120),
    id: String(t.id || '').slice(0, 120),
    nameAttr: String(t.getAttribute('name') || '').slice(0, 120),
    href: String(t.getAttribute('href') || '').slice(0, 240),
    disabled: !!(t.disabled || t.getAttribute("aria-disabled") === "true"),
    box: {x: r.x, y: r.y, width: r.width, height: r.height}
  });
}"""

def _at_point(x, y):
    expr = "(function(){const e=document.elementFromPoint(%s,%s);const f=%s;return f(e);})()" % (float(x), float(y), _ELEM_JS)
    return _elem_info_from_js(expr)

def _focused():
    expr = "(function(){const f=%s;return f(document.activeElement);})()" % _ELEM_JS
    return _elem_info_from_js(expr)

def _by_selector(selector):
    expr = "(function(){const e=document.querySelector(%s);const f=%s;return f(e);})()" % (json.dumps(selector), _ELEM_JS)
    return _elem_info_from_js(expr)

def _active_step_desc():
    try:
        with open(_TRACE + ".desc", "r", encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        return ""

def _save_requirement_prefix(desc):
    text = str(desc or "")
    m = re.search(r"(?i)\bclick\s+(?:the\s+)?(?:save|保存)\b|点击\s*(?:save|保存)", text)
    if m:
        return text[:m.start()]
    return text

def _is_save_target(info):
    if not info:
        return False
    name = str(info.get("name") or info.get("label") or info.get("labelText") or info.get("ariaLabel") or "").strip().lower()
    if not name:
        return False
    return name in ("save", "保存") or name.endswith(" save") or name.endswith("保存") and len(name) <= 12

def _step_missing_values(desc):
    import re as _re
    from decimal import Decimal
    text = _save_requirement_prefix(desc)
    if not text:
        return []
    quoted = []
    for pattern in (r'["“]([^"”]{2,160})["”]', r"(?<![A-Za-z0-9_])'([^']{2,160})'(?![A-Za-z0-9_])"):
        for m in _re.finditer(pattern, text):
            v = m.group(1).strip()
            if v and v not in quoted and not _re.fullmatch(r"[\d\s.,:$€¥%/-]+", v):
                quoted.append(v)
    numeric = [m.group(1) for m in _re.finditer(r"(?<![A-Za-z0-9_.-])(\d+(?:[.,]\d+)?)(?![A-Za-z0-9_.-])", text)]
    if not quoted and not numeric:
        return []
    expr = """(() => {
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
    try:
        raw = _ORIG_JS(expr)
        data = raw if isinstance(raw, dict) else json.loads(raw) if isinstance(raw, str) and raw else {}
    except Exception:
        data = {}
    hay_raw = str(data.get("text") or "") + "\n" + "\n".join(str(v) for v in (data.get("vals") or []))
    hay = re.sub(r"\s+", " ", hay_raw).lower()
    if not hay:
        return []
    missing = []
    for token in quoted:
        if re.sub(r"\s+", " ", token).strip().lower() not in hay:
            missing.append(token)
    def norm_num(v):
        try:
            return str(Decimal(v).normalize())
        except Exception:
            return None
    page_nums = set()
    for m in re.finditer(r"\d+(?:[.,]\d+)?", hay_raw):
        raw_num = m.group(0)
        for variant in (raw_num.replace(",", ""), raw_num.replace(",", ".")):
            n = norm_num(variant)
            if n is not None:
                page_nums.add(n)
    for raw_num in numeric:
        if raw_num in missing:
            continue
        if len(raw_num) >= 12:
            if raw_num.lower() not in hay:
                missing.append(raw_num)
            continue
        n = norm_num(raw_num.replace(",", ""))
        if n is not None and n not in page_nums:
            missing.append(raw_num)
    # 开关状态核对：只有确实找到开关控件且与要求状态相反时才阻塞。
    for m in re.finditer(r"switch(?:es)?\s+([A-Za-z][A-Za-z0-9 /-]{1,30}?)\s+(on|off)", text, re.I):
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
            sw_raw = _ORIG_JS(sw_expr)
            sw_val = str(sw_raw or "").strip()
            if sw_val in ("0", "1") and (sw_val == "1") != want_on:
                missing.append(sw_label + "开关")
        except Exception:
            pass
    out = []
    for item in missing:
        if item not in out:
            out.append(item)
    return out[:8]
