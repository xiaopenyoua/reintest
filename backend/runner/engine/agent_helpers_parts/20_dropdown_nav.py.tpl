def scroll(x, y, dy=-300, dx=0):
    _JS_READS[0] = 0
    _SUPPRESS[0] += 1
    try:
        result = _orig_scroll(x, y, dy=dy, dx=dx)
    finally:
        _SUPPRESS[0] -= 1
    _emit({"op": "scroll", "x": x, "y": y, "dy": dy, "dx": dx, "ok": True, "ts": time.time()})
    return result
_H.scroll = scroll

_orig_goto = _H.goto_url
def goto_url(url):
    _JS_READS[0] = 0
    _SUPPRESS[0] += 1
    try:
        result = _orig_goto(url)
    except Exception as exc:
        _SUPPRESS[0] -= 1
        _emit({"op": "goto", "url": str(url), "ok": False, "error": str(exc)[:300], "ts": time.time()})
        raise
    finally:
        if _SUPPRESS[0] > 1:
            _SUPPRESS[0] -= 1
    _SUPPRESS[0] -= 1
    _emit({"op": "goto", "url": str(url), "ok": True, "ts": time.time()})
    return result
_H.goto_url = goto_url

_orig_new_tab = _H.new_tab
def _apply_viewport():
    try:
        _H.cdp("Emulation.setDeviceMetricsOverride", width=1920, height=1080, deviceScaleFactor=1, mobile=False)
    except Exception:
        pass

def new_tab(*args, **kwargs):
    _JS_READS[0] = 0
    url = args[0] if args else kwargs.get("url", "about:blank")
    _SUPPRESS[0] += 1
    try:
        result = _orig_new_tab(*args, **kwargs)
        _apply_viewport()
    except Exception as exc:
        _SUPPRESS[0] -= 1
        _emit({"op": "goto", "url": str(url), "new_tab": True, "ok": False, "error": str(exc)[:300], "ts": time.time()})
        raise
    finally:
        if _SUPPRESS[0] > 1:
            _SUPPRESS[0] -= 1
    _SUPPRESS[0] -= 1
    _emit({"op": "goto", "url": str(url), "new_tab": True, "ok": True, "ts": time.time()})
    return result
_H.new_tab = new_tab

# Generic dropdown selector: find a visible control by its label text, click it
# with real mouse events, then click the visible option with matching text.
def choose_option(label_text, option_text):
    import json as _json, time as _time
    def _rect_js(expr):
        try:
            raw = _H.js(expr)
            return _json.loads(raw) if isinstance(raw, str) and raw else None
        except Exception:
            return None
    label_json = _json.dumps(str(label_text or ""), ensure_ascii=False)
    option_json = _json.dumps(str(option_text or ""), ensure_ascii=False)
    find_control_js = """(() => {
      const label = %s;
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
        return r.width > 3 && r.height > 3 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
          r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
      const want = norm(label).replace(/[:：]+$/, '');
      const labs = [...document.querySelectorAll('label,span,div,p,th,dt')].filter(el => {
        const raw = norm(el.innerText || el.textContent);
        const t = raw.replace(/[:：]+$/, '');
        const colLike = t === raw && want.length >= 3 && t.startsWith(want + ' ') && t.length <= want.length + 4;
        return (t === want || colLike) && el.children.length === 0 && vis(el);
      });
      const controls = [...document.querySelectorAll('select,input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]),[role="combobox"],button,[role="button"],[aria-haspopup],[aria-expanded],[tabindex="0"],[class*="cursor-pointer"],[class*="listbox" i],[class*="combobox" i]')].filter(vis).map(c => {
        if (c.tagName.toLowerCase() === 'input') {
          const r = c.getBoundingClientRect();
          if (r.width < 60 || String(c.getAttribute('role') || '').toLowerCase() === 'combobox') {
            let p = c.parentElement;
            for (let k = 0; p && k < 5; k += 1, p = p.parentElement) {
              const pr = p.getBoundingClientRect();
              if (pr.width >= 120 && pr.height >= 28 && pr.height <= 70) return p;
            }
          }
        }
        return c;
      });
      let best = null;
      let bestEl = null;
      for (const lab of labs) {
        const lr = lab.getBoundingClientRect();
        for (const c of controls) {
          const r = c.getBoundingClientRect();
          const cy = r.top + r.height / 2, ly = lr.top + lr.height / 2;
          if (Math.abs(cy - ly) > 90) continue;
          if (r.left < lr.left - 200 && r.top < lr.bottom) continue;
          let dist = Math.abs(cy - ly) * 4 + Math.max(0, r.left - lr.right) + Math.max(0, lr.left - r.left);
          const ctag = c.tagName.toLowerCase();
          const crole = String(c.getAttribute('role') || '').toLowerCase();
          if (ctag === 'input' && crole !== 'combobox' && !c.hasAttribute('list')) dist += 160;
          if (!best || dist < best.dist) { best = {dist, tag: ctag, x: r.left + r.width / 2, y: r.top + r.height / 2, id: c.id || ''}; bestEl = c; }
        }
        for (const el of document.querySelectorAll('label')) {
          if (el === lab && el.getAttribute('for')) {
            const c = document.getElementById(el.getAttribute('for'));
            if (c && vis(c)) { const r = c.getBoundingClientRect(); best = {dist: -1, tag: c.tagName.toLowerCase(), x: r.left + r.width / 2, y: r.top + r.height / 2, id: c.id || ''}; bestEl = c; }
          }
        }
      }
      if (bestEl) {
        bestEl.setAttribute('data-reintest-ctrl', '1');
        try { bestEl.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'}); } catch (e) {}
        const rr = bestEl.getBoundingClientRect();
        best = {dist: best ? best.dist : -1, tag: bestEl.tagName.toLowerCase(), x: rr.left + rr.width / 2, y: rr.top + rr.height / 2, id: bestEl.id || ''};
      }
      return JSON.stringify(best);
    })()""" % label_json
    control = _rect_js(find_control_js)
    if not control:
        return "choose_option: 未找到字段 %s 的可见控件" % label_text
    # 幂等：如果该字段已经显示目标值（例如重试重复选择），直接返回成功，避免再次点击导致值丢失。
    try:
        check_js = """(() => {
          const el = document.querySelector('[data-reintest-ctrl="1"]');
          if (!el) return '';
          const option = %s;
          const norm = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
          const tag = el.tagName.toLowerCase();
          if (tag === 'select') {
            const sel = el.options[el.selectedIndex];
            return (sel && (norm(sel.textContent) === norm(option) || norm(sel.value) === norm(option))) ? '1' : '';
          }
          if ((tag === 'input' || tag === 'textarea') && norm(el.value).includes(norm(option)) && el.getAttribute('aria-expanded') !== 'true') return '1';
          let p = el, depth = 0;
          while (p && depth < 3) {
            const txt = norm(p.innerText || p.textContent);
            if (txt && txt.length < 400 && txt.includes(norm(option))) return '1';
            p = p.parentElement; depth += 1;
          }
          return '';
        })()""" % option_json
        already = _ORIG_JS(check_js)
        if str(already).strip() == "1":
            try:
                _ORIG_JS("(() => { const el = document.querySelector('[data-reintest-ctrl=\"1\"]'); if (el) el.removeAttribute('data-reintest-ctrl'); return true; })()")
            except Exception:
                pass
            return "choose_option: 已选择 %s（字段 %s）" % (option_text, label_text)
    except Exception:
        pass
    if control.get("tag") == "select":
        sel_js = """(() => { const el = document.querySelector('[data-reintest-ctrl="1"]'); if (!el) return 'missing';
          const opt = [...el.options].find(o => String(o.textContent || '').trim().toLowerCase() === %s || String(o.value || '').toLowerCase() === %s);
          if (!opt) { el.removeAttribute('data-reintest-ctrl'); return 'no-option'; }
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value') && Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
          if (setter) setter.call(el, opt.value); else el.value = opt.value;
          el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true}));
          const out = String(opt.textContent || '').trim(); el.removeAttribute('data-reintest-ctrl'); return out; })()""" % (option_json, option_json)
        try:
            return "choose_option: select -> %s" % str(_ORIG_JS(sel_js))
        except Exception as exc:
            return "choose_option: select 失败 %s" % str(exc)[:120]
    # Bring control into view if needed, then open with a real mouse click.
    try:
        if float(control.get("y", 0)) > 1000:
            _H.scroll(float(control["x"]), float(control["y"]), dy=300)
            _time.sleep(0.4)
        click_at_xy(float(control["x"]), float(control["y"]))
    except Exception as exc:
        return "choose_option: 点击控件失败 %s" % str(exc)[:120]
    _time.sleep(1.2)
    find_option_js = """(() => {
      const option = %s;
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
        return r.width > 3 && r.height > 3 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
          r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
      const hit = (el, r) => {
        const x = r.left + r.width/2, y = r.top + r.height/2;
        if (x < 4 || x > innerWidth - 4 || y < 4 || y > innerHeight - 4) return false;
        const top = document.elementFromPoint(x, y);
        return !!(top && (top === el || el.contains(top) || top.contains(el)));
      };
      const nodes = [...document.querySelectorAll('[role="option"],[role="menuitem"],li,div,span')].filter(el => {
        if (!vis(el)) return false; const t = norm(el.innerText || el.textContent);
        if (!(t === norm(option) || t.startsWith(norm(option)))) return false; const r = el.getBoundingClientRect();
        return r.width < 900 && r.height < 120 && hit(el, r);
      });
      nodes.sort((a,b) => { const ar=a.getBoundingClientRect(), br=b.getBoundingClientRect(); return ar.width*ar.height - br.width*br.height; });
      if (!nodes.length) return '';
      const r = nodes[0].getBoundingClientRect();
      return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2});
    })()""" % option_json
    opt_pos = _rect_js(find_option_js)
    if not opt_pos:
        # 输入过滤词并轮询等待异步加载的 option；若未出现则重新展开控件再试一次。
        try:
            for _attempt in range(2):
                if _attempt == 0:
                    type_text(str(option_text))
                else:
                    try:
                        click_at_xy(float(control["x"]), float(control["y"]))
                        _time.sleep(0.4)
                        click_at_xy(float(control["x"]), float(control["y"]), clicks=3)
                        _time.sleep(0.1)
                        _orig_press("Backspace", 0)
                        _time.sleep(0.1)
                    except Exception:
                        pass
                    type_text(str(option_text))
                for _wait in range(32):
                    _time.sleep(0.25)
                    opt_pos = _rect_js(find_option_js)
                    if opt_pos:
                        break
                if opt_pos:
                    break
            if not opt_pos:
                press_key("Enter")
                _time.sleep(0.4)
                try:
                    verify_js = """(() => {
                      const el = document.querySelector('[data-reintest-ctrl="1"]');
                      const option = %s;
                      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                      if (!el) return '';
                      if ((el.tagName.toLowerCase() === 'input' || el.tagName.toLowerCase() === 'textarea') && norm(el.value).includes(norm(option)) && el.getAttribute('aria-expanded') !== 'true') return '1';
                      let p = el, depth = 0;
                      while (p && depth < 3) {
                        const txt = norm(p.innerText || p.textContent);
                        if (txt && txt.length < 400 && txt.includes(norm(option))) return '1';
                        p = p.parentElement; depth += 1;
                      }
                      return '';
                    })()""" % option_json
                    if str(_ORIG_JS(verify_js)).strip() == "1":
                        return "choose_option: 已选择 %s（字段 %s）" % (option_text, label_text)
                except Exception:
                    pass
                try:
                    dbg = _ORIG_JS("""(() => {
                      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim();
                      const opts = [...document.querySelectorAll('[role="option"],[role="menuitem"],li')].filter(el => {
                        const r = el.getBoundingClientRect();
                        return r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < innerHeight;
                      }).slice(0, 20).map(el => norm(el.innerText || el.textContent).slice(0, 120));
                      const el = document.querySelector('[data-reintest-ctrl="1"]');
                      return JSON.stringify({value: el && el.value, options: opts, url: location.href});
                    })()""")
                    _emit({"op": "choose_debug", "label": str(label_text), "option": str(option_text), "debug": str(dbg)[:2000], "ts": time.time()})
                except Exception:
                    pass
                raise RuntimeError("choose_option 失败：未找到可点击选项 %s（字段 %s）；请关闭下拉/清空搜索后重试，或改用其他匹配文本" % (option_text, label_text))
        except RuntimeError:
            raise
        except Exception as exc:
            return "choose_option: 未找到选项 %s (%s)" % (option_text, str(exc)[:100])
    try:
        _OPTION_TRUST[0] = True
        try:
            click_at_xy(float(opt_pos["x"]), float(opt_pos["y"]))
        finally:
            _OPTION_TRUST[0] = False
        _time.sleep(0.5)
        try:
            selected_now = str(_ORIG_JS("""(() => {
              const el = document.querySelector('[data-reintest-ctrl="1"]');
              if (!el) return '';
              const option = %s;
              const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
              if ((el.tagName.toLowerCase() === 'input' || el.tagName.toLowerCase() === 'textarea') && norm(el.value).includes(norm(option))) return '1';
              let p = el, depth = 0;
              while (p && depth < 3) {
                const txt = norm(p.innerText || p.textContent);
                if (txt && txt.length < 400 && txt.includes(norm(option))) return '1';
                p = p.parentElement; depth += 1;
              }
              return '';
            })()""" % option_json) or "").strip()
            still_open = _ORIG_JS("""(() => [...document.querySelectorAll('[role="listbox"],[role="option"]')].some(el => {
              const r = el.getBoundingClientRect();
              const st = getComputedStyle(el);
              return r.width > 2 && r.height > 2 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01;
            }))()""")
            if selected_now != "1" and str(still_open).strip().lower() in ("true", "1"):
                _orig_press("Escape", 0)
                _time.sleep(0.1)
        except Exception:
            pass
        return "choose_option: 已选择 %s（字段 %s）" % (option_text, label_text)
    except Exception as exc:
        return "choose_option: 点击选项失败 %s" % str(exc)[:120]


