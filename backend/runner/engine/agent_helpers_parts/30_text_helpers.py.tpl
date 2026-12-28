# Generic high-level helpers: reduce model observation/action rounds while
# still performing real mouse clicks and keyboard input (and recording trace).
def click_text(text, role=""):
    import json as _json, time as _time
    target = str(text or "").strip().lower()
    role_s = str(role or "").strip().lower()
    js_code = """(() => {
      const target = %s, role = %s;
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
        return r.width > 2 && r.height > 2 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
          r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
      const sels = 'a,button,[role="button"],[role="link"],[role="menuitem"],[role="option"],[role="tab"],label,th,td,span,div,p,li';
      const nodes = [...document.querySelectorAll(sels)].filter(el => {
        if (!vis(el)) return false;
        const t = norm(el.innerText || el.textContent);
        if (!t || t.length > 160) return false;
        if (role && !(el.tagName.toLowerCase() === role || String(el.getAttribute('role') || '').toLowerCase() === role)) return false;
        return t === target || t.includes(target);
      });
      if (!nodes.length) return '';
      const score = (el) => {
        const t = norm(el.innerText || el.textContent);
        const r = el.getBoundingClientRect();
        const interactive = ['a','button'].includes(el.tagName.toLowerCase()) || ['button','link','menuitem','option','tab'].includes(String(el.getAttribute('role') || '').toLowerCase());
        return [t === target ? 0 : 1, interactive ? 0 : 1, r.width * r.height];
      };
      nodes.sort((a, b) => { const sa = score(a), sb = score(b); return sa[0]-sb[0] || sa[1]-sb[1] || sa[2]-sb[2]; });
      const el = nodes[0], r = el.getBoundingClientRect();
      return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2, text: norm(el.innerText || el.textContent).slice(0, 120)});
    })()""" % (_json.dumps(target), _json.dumps(role_s))
    try:
        raw = _ORIG_JS(js_code)
        pos = _json.loads(raw) if isinstance(raw, str) and raw else None
    except Exception:
        pos = None
    if not pos:
        return "click_text: 未找到文本 %s" % text
    try:
        click_at_xy(float(pos["x"]), float(pos["y"]))
        _time.sleep(0.2)
        return "click_text: 已点击 %s" % text
    except Exception as exc:
        return "click_text: 点击失败 %s" % str(exc)[:120]

def open_save_menu():
    """点击 Save 主按钮右侧的空白下拉箭头按钮，打开 Save 旁菜单（Mark Sent / Enter Payment / Delete 等）。"""
    js_code = """(() => {
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim();
      const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
        return r.width > 4 && r.height > 4 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
          r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
      const buttons = [...document.querySelectorAll('button,[role="button"],a')].filter(vis);
      const saveBtns = buttons.filter(el => norm(el.innerText || el.textContent).toLowerCase() === 'save');
      if (!saveBtns.length) return '';
      saveBtns.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      const save = saveBtns[saveBtns.length - 1];
      const sr = save.getBoundingClientRect();
      const cands = buttons.filter(el => {
        if (el === save) return false;
        const r = el.getBoundingClientRect();
        if (Math.abs((r.top + r.height/2) - (sr.top + sr.height/2)) > 30) return false;
        if (r.right < sr.left - 10 || r.left > sr.right + 80) return false;
        const txt = norm(el.innerText || el.textContent).toLowerCase();
        if (txt && txt !== 'save') return false;
        return r.width < 180 && r.height < 80;
      });
      if (!cands.length) return '';
      cands.sort((a, b) => {
        const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
        const da = Math.abs(ar.right - sr.right) + Math.abs(ar.left - sr.left) * 0.3;
        const db = Math.abs(br.right - sr.right) + Math.abs(br.left - sr.left) * 0.3;
        return da - db;
      });
      const r = cands[0].getBoundingClientRect();
      return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2});
    })()"""
    try:
        raw = _ORIG_JS(js_code)
        pos = json.loads(raw) if isinstance(raw, str) and raw else None
    except Exception:
        pos = None
    if not pos:
        return "open_save_menu: 未找到 Save 旁菜单按钮"
    try:
        click_at_xy(float(pos["x"]), float(pos["y"]))
        time.sleep(0.45)
        return "open_save_menu: 已打开 Save 菜单"
    except Exception as exc:
        return "open_save_menu: 打开失败 %s" % str(exc)[:120]

def save_menu_action(action_text):
    """打开 Save 旁菜单并点击与 action_text 精确匹配的可见菜单项。"""
    import json as _json, time as _time
    want = str(action_text or "").strip()
    find_item_js = """(() => {
      const want = %s;
      const norm = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
        return r.width > 3 && r.height > 3 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
          r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
      const sel = 'a,button,[role="menuitem"],[role="option"],li';
      const nodes = [...document.querySelectorAll(sel)].filter(el => {
        if (!vis(el)) return false;
        const tag = String(el.tagName || '').toLowerCase();
        const txt = norm(el.innerText || el.textContent);
        if (txt !== want) return false;
        if (tag === 'a' || tag === 'button' || el.getAttribute('role') === 'menuitem' || el.getAttribute('role') === 'option') return true;
        return el.children.length === 0;
      });
      if (!nodes.length) return '';
      nodes.sort((a, b) => { const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect(); return ar.width * ar.height - br.width * br.height; });
      const r = nodes[0].getBoundingClientRect();
      return JSON.stringify({x: r.left + r.width / 2, y: r.top + r.height / 2, text: norm(nodes[0].innerText || nodes[0].textContent)});
    })()""" % _json.dumps(want.lower())
    for attempt in range(2):
        opened = open_save_menu()
        if "未找到" in opened:
            return opened
        pos = None
        for _wait in range(10):
            try:
                raw = _ORIG_JS(find_item_js)
                pos = _json.loads(raw) if isinstance(raw, str) and raw else None
            except Exception:
                pos = None
            if pos:
                break
            _time.sleep(0.25)
        if pos:
            try:
                click_at_xy(float(pos["x"]), float(pos["y"]))
                _time.sleep(0.25)
                return "save_menu_action: 已点击菜单项 %s" % want
            except Exception as exc:
                return "save_menu_action: 点击 %s 失败 %s" % (want, str(exc)[:100])
        try:
            _orig_press("Escape", 0)
        except Exception:
            pass
        _time.sleep(0.25)
    res = click_text(want)
    _time.sleep(0.25)
    return "save_menu_action: 菜单中未找到精确项 %s，已回退 click_text（%s）" % (want, res)
