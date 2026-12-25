def enable_advanced_settings():
    """Toggle the Advanced Settings switch on guided create forms to expose the full form."""
    import json as _json, time as _time
    js_find = """(() => {
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
        return r.width > 3 && r.height > 3 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
          r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
      const labels = [...document.querySelectorAll('span,div,label,button,p')].filter(el => {
        if (!vis(el)) return false;
        if (el.children.length > 0) return false;
        return ['advanced settings', '高级设置', '显示全部字段', '全部字段', '显示全部'].includes(norm(el.innerText || el.textContent));
      });
      const switches = [...document.querySelectorAll('[role="switch"],input[type="checkbox"],button[aria-checked]')].filter(vis);
      for (const lab of labels) {
        const lr = lab.getBoundingClientRect(), ly = lr.top + lr.height / 2;
        for (const sw of switches) {
          const sr = sw.getBoundingClientRect(), sy = sr.top + sr.height / 2;
          if (Math.abs(sy - ly) <= 48 && sr.left >= lr.left - 80 && sr.left <= lr.right + 280) {
            const checked = !!(sw.checked || sw.getAttribute('aria-checked') === 'true');
            return JSON.stringify({x: sr.left + sr.width / 2, y: sr.top + sr.height / 2, checked});
          }
        }
      }
      return '';
    })()"""
    try:
        raw = _ORIG_JS(js_find)
        info = _json.loads(raw) if isinstance(raw, str) and raw else None
    except Exception:
        info = None
    if not info:
        return "enable_advanced_settings: 未找到 Advanced Settings 开关"
    if info.get("checked"):
        return "enable_advanced_settings: 已是完整表单（Advanced Settings 已开启）"
    try:
        click_at_xy(float(info["x"]), float(info["y"]))
        _time.sleep(1.0)
        raw2 = _ORIG_JS(js_find)
        info2 = _json.loads(raw2) if isinstance(raw2, str) and raw2 else None
        if info2 and not info2.get("checked"):
            click_at_xy(float(info2["x"]), float(info2["y"]))
            _time.sleep(1.0)
            raw2 = _ORIG_JS(js_find)
            info2 = _json.loads(raw2) if isinstance(raw2, str) and raw2 else None
        for _ in range(24):
            try:
                path = str(_ORIG_JS("location.pathname") or "")
            except Exception:
                path = ""
            if path and "/guided" not in path:
                break
            _time.sleep(0.25)
        return "enable_advanced_settings: 已开启 Advanced Settings，切换至完整表单"
    except Exception as exc:
        return "enable_advanced_settings: 切换失败 %s" % str(exc)[:120]
_H.enable_advanced_settings = enable_advanced_settings


def set_list_filter(label_text, option_text):
    """Set a visible list filter control (label: current value) to only option_text, clicking Reset/Apply if present."""
    import json as _json, time as _time
    label = str(label_text or "").strip()
    option = str(option_text or "").strip()
    if not label or not option:
        return "set_list_filter: 需要提供筛选标签与目标选项"

    def _state():
        raw = _ORIG_JS("""(() => {
          const label = %s;
          const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim();
          const esc = (v) => v.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');
          const rx = new RegExp('^' + esc(label) + '\\\\s*[:：]\\\\s*(\\\\S.*)$', 'i');
          const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
            return r.width > 3 && r.height > 3 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
              r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
          const area = (el) => { const r = el.getBoundingClientRect(); return r.width * r.height; };
          const cands = [...document.querySelectorAll('button,[role="button"],div,span')].filter(el => {
            if (!vis(el)) return false;
            const r = el.getBoundingClientRect();
            if (r.width < 50 || r.height < 18 || r.width > 560 || r.height > 110) return false;
            const t = norm(el.innerText || el.textContent);
            return rx.test(t) && t.length < 120;
          });
          cands.sort((a, b) => area(a) - area(b));
          if (!cands.length) return '';
          const el = cands[0];
          const t = norm(el.innerText || el.textContent);
          const m = t.match(rx);
          const r = el.getBoundingClientRect();
          return JSON.stringify({value: (m ? m[1] : '').trim(), text: t, x: r.left + r.width / 2, y: r.top + r.height / 2});
        })()""" % _json.dumps(label))
        try:
            return _json.loads(raw) if isinstance(raw, str) and raw else None
        except Exception:
            return None

    def _click_text_node(want, role_selector="button,[role='button']"):
        raw = _ORIG_JS("""(() => {
          const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
          const want = %s;
          const synonyms = (want === 'reset') ? ['reset', '重置', '清除'] : ((want === 'apply') ? ['apply', '应用', '确定'] : [want]);
          const sel = %s;
          const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
            return r.width > 3 && r.height > 3 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
              r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
          const nodes = [...document.querySelectorAll(sel)].filter(el => {
            if (!vis(el)) return false;
            const t = norm(el.innerText || el.textContent);
            if (!synonyms.includes(t)) return false;
            const r = el.getBoundingClientRect();
            return r.width > 8 && r.height > 8 && r.width < 560 && r.height < 100;
          });
          nodes.sort((a, b) => { const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect(); return ar.width * ar.height - br.width * br.height; });
          if (!nodes.length) return '';
          const el = nodes[0];
          const r = el.getBoundingClientRect();
          return JSON.stringify({x: r.left + r.width / 2, y: r.top + r.height / 2});
        })()""" % (_json.dumps(option.lower()), _json.dumps(role_selector)))
        try:
            return _json.loads(raw) if isinstance(raw, str) and raw else None
        except Exception:
            return None

    state = _state()
    if not state:
        return "set_list_filter: 未找到筛选 %s" % label
    if option.lower() in [v.strip().lower() for v in str(state.get("value") or "").split(",")]:
        return "%s 筛选已包含 %s" % (label, option)
    for _attempt in range(2):
        try:
            click_at_xy(float(state["x"]), float(state["y"]))
            _time.sleep(0.6)
            reset_pos = _click_text_node("reset")
            if reset_pos:
                click_at_xy(float(reset_pos["x"]), float(reset_pos["y"]))
                _time.sleep(0.35)
            option_pos = _click_text_node(option.lower(), "[role='option'],[role='menuitem'],li,div,span")
            if not option_pos:
                _time.sleep(0.5)
                option_pos = _click_text_node(option.lower(), "[role='option'],[role='menuitem'],li,div,span")
            if option_pos:
                click_at_xy(float(option_pos["x"]), float(option_pos["y"]))
                _time.sleep(0.35)
            apply_pos = _click_text_node("apply")
            if apply_pos:
                click_at_xy(float(apply_pos["x"]), float(apply_pos["y"]))
                _time.sleep(1.1)
            else:
                _time.sleep(0.6)
        except Exception as exc:
            return "set_list_filter 失败：%s" % str(exc)[:120]
        state = _state()
        if state and option.lower() in [v.strip().lower() for v in str(state.get("value") or "").split(",")]:
            return "已将 %s 筛选设置为包含 %s" % (label, option)
    return "set_list_filter: %s 当前为 %s，未能设置为 %s" % (label, (state or {}).get("value") or "未知", option)
_H.set_list_filter = set_list_filter

def reopen_entry():
    """Reopen the configured entry URL to recover an expired auto-login session."""
    entry = os.environ.get("REINTEST_ENTRY_URL") or ""
    if not entry:
        return "reopen_entry: 未配置入口地址"
    try:
        _H.goto_url(entry)
        time.sleep(2.0)
        return "已重新打开入口地址，等待会话恢复后再继续当前步骤"
    except Exception as exc:
        return "reopen_entry 失败：%s" % str(exc)[:120]
_H.reopen_entry = reopen_entry



# Raw CDP fallback for direct model cdp() calls.
_orig_send = _H._send
def _safe_int(value):
    try: return int(value)
    except Exception: return 0

def _traced_send(req, *args, **kwargs):
    if _SUPPRESS[0] == 0 and isinstance(req, dict):
        method = req.get("method")
        params = req.get("params") or {}
        if method == "Page.navigate":
            _emit({"op": "goto", "url": str(params.get("url") or ""), "ok": True, "ts": time.time()})
        elif method == "Page.reload":
            _emit({"op": "reload", "ok": True, "ts": time.time()})
        elif method == "Input.dispatchMouseEvent":
            t = params.get("type")
            if t in ("mousePressed", "mouseReleased", "mouseWheel"):
                _emit({"op": "raw_mouse", "type": t, "x": params.get("x"), "y": params.get("y"), "button": params.get("button"), "clickCount": params.get("clickCount"), "deltaY": params.get("deltaY"), "ts": time.time()})
        elif method == "Input.insertText":
            _emit({"op": "raw_text", "text": _safe_text(params.get("text") or ""), "text_len": len(str(params.get("text") or "")), "ts": time.time()})
        elif method == "Input.dispatchKeyEvent":
            key = params.get("key")
            if key in _SAFE_KEYS and params.get("type") in ("keyDown", "rawKeyDown"):
                _emit({"op": "press", "key": key, "ok": True, "ts": time.time()})
        elif method == "Runtime.evaluate":
            expr = str(params.get("expression") or "")
            if any(tok in expr for tok in (".click()", "dispatchEvent(new MouseEvent", "dispatchEvent(new PointerEvent")):
                _emit({"op": "js_action", "kind": "click", "ts": time.time()})
            elif (".value =" in expr or ".value=" in expr) and ("input" in expr.lower() or "change" in expr.lower() or "fill" in expr.lower()):
                _emit({"op": "js_action", "kind": "fill", "ts": time.time()})
    return _orig_send(req, *args, **kwargs)
_H._send = _traced_send
