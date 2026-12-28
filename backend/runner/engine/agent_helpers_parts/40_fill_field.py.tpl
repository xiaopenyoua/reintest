def fill_field(label_text, value, index=0):
    import json as _json, time as _time
    label = str(label_text or "")
    # 开关/复选框：fill_field('开关标签','on/off') 根据当前状态点击切换。
    val_state = str(value or "").strip().lower()
    if val_state in ("on", "off", "true", "false", "yes", "no", "1", "0", "开启", "打开", "关闭", "开", "关"):
        want_on = val_state in ("on", "true", "yes", "1", "开启", "打开", "开")
        sw_js = """(() => {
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
                const checked = !!(c.checked || c.getAttribute('aria-checked') === 'true');
                c.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
                const rr = c.getBoundingClientRect();
                return JSON.stringify({x: rr.left + rr.width/2, y: rr.top + rr.height/2, checked});
              }
            }
          }
          return '';
        })()""" % _json.dumps(label)
        try:
            raw_sw = _ORIG_JS(sw_js)
            sw = _json.loads(raw_sw) if isinstance(raw_sw, str) and raw_sw else None
        except Exception:
            sw = None
        if sw:
            if bool(sw.get("checked")) != want_on:
                try:
                    try:
                        open_list = _ORIG_JS("(() => !!document.querySelector('[role=\"listbox\"],[role=\"option\"]'))()")
                        if str(open_list).strip().lower() in ("true", "1"):
                            _orig_press("Escape", 0)
                            _time.sleep(0.15)
                    except Exception:
                        pass
                    raw_fresh = _ORIG_JS(sw_js)
                    fresh = _json.loads(raw_fresh) if isinstance(raw_fresh, str) and raw_fresh else None
                    if fresh:
                        sw = fresh
                    if bool(sw.get("checked")) == want_on:
                        return "fill_field: 已设置开关 %s = %s" % (label, value)
                    try:
                        sw_y = float(sw.get("y", 0))
                        if sw_y > 1040 or sw_y < 10:
                            _H.scroll(960, 540, dy=int(sw_y - 540))
                            _time.sleep(0.4)
                            raw_fresh2 = _ORIG_JS(sw_js)
                            fresh2 = _json.loads(raw_fresh2) if isinstance(raw_fresh2, str) and raw_fresh2 else None
                            if fresh2:
                                sw = fresh2
                    except Exception:
                        pass
                    click_at_xy(float(sw["x"]), float(sw["y"]))
                    _time.sleep(0.3)
                    raw_after = _ORIG_JS(sw_js)
                    sw_after = _json.loads(raw_after) if isinstance(raw_after, str) and raw_after else None
                    if sw_after and bool(sw_after.get("checked")) != want_on:
                        return "fill_field: 切换开关失败：%s 当前仍为 %s，请重新点击开关中心并核对 aria-checked" % (label, "开启" if sw_after.get("checked") else "关闭")
                except Exception as exc:
                    return "fill_field: 切换开关失败 %s" % str(exc)[:120]
            return "fill_field: 已设置开关 %s = %s" % (label, value)
    is_num = bool(re.fullmatch(r"[-+]?\d+(?:[.,]\d+)?", str(value or "").strip()))
    try:
        _desc_row = str(_active_step_desc() or "")
    except Exception:
        _desc_row = ""
    row_ctx = bool(re.search(r"(this invoice|this item|this row|this record|for this|selected row|line item|\brow\b|该行|这张|本条|对应行|指定行|该记录)", _desc_row, re.I))
    js_find = """(() => {
      const label = %s, pick = %s, numeric = %s, rowCtx = %s;
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const target = norm(label);
      const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
        return r.width > 4 && r.height > 4 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01; };
      let controls = [...document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="submit"]):not([type="button"]), textarea')].filter(vis);
      if (numeric) controls = controls.filter(c => String(c.getAttribute('role') || '').toLowerCase() !== 'combobox' && !c.closest('[class*="react-select" i],[class*="combobox" i],[role="combobox"]'));
      const cleanLabel = (v) => norm(v).replace(/[:：*＊]+/g, '').trim();
      const matchLabel = (v) => { const t = cleanLabel(v); return t === target; };
      const matchLoose = (v) => {
        if (!numeric) return false;
        const t = cleanLabel(v);
        return !!t && t.length >= 3 && target.length >= 3 && (t.includes(target) || target.includes(t));
      };
      const matchAttr = (v) => {
        const t = norm(v);
        return !!t && (t === target || t.startsWith(target + ' ') || t.startsWith(target + '_') || t.endsWith('_' + target) || t.endsWith(' ' + target));
      };
      const matchAttrLoose = (v) => {
        if (!numeric) return false;
        const t = norm(v);
        return !!t && t.length >= 3 && target.length >= 3 && t.includes(target);
      };
      const labels = [...document.querySelectorAll('label,th,[role="columnheader"],span,div,p,dt,legend')].filter(el => {
        if (!el || !vis(el)) return false;
        const tag = el.tagName.toLowerCase();
        if (!['label','th','dt','legend'].includes(tag) && el.children.length > 0) return false;
        const text = el.innerText || el.textContent;
        return matchLabel(text) || matchLoose(text);
      });
      const scored = [];
      for (const c of controls) {
        const attrVals = [c.getAttribute('aria-label'), c.getAttribute('placeholder'), c.getAttribute('name'), c.id, c.getAttribute('title')];
        const cl = c.labels && c.labels.length ? cleanLabel(c.labels[0].innerText) : '';
        let best = null;
        if (target && (attrVals.some(matchAttr) || cl === target)) best = 0;
        else if (target && (attrVals.some(matchAttrLoose))) best = 60;
        for (const lab of labels) {
          const labText = lab.innerText || lab.textContent;
          const exactLab = matchLabel(labText);
          const looseLab = !exactLab && matchLoose(labText);
          const cell = lab.closest('th,[role="columnheader"]') || lab;
          const isHeader = !!lab.closest('th,[role="columnheader"]');
          const lr = cell.getBoundingClientRect(), cr = c.getBoundingClientRect();
          const cy = cr.top + cr.height/2, ly = lr.top + lr.height/2;
          let d = 9999;
          if (Math.abs(cy - ly) <= Math.max(36, cr.height)) {
            if (cr.left >= lr.left - 80 && cr.left <= lr.right + 40) d = Math.abs(cy - ly) * 2 + Math.max(0, cr.left - lr.right);
            else if (!isHeader && lr.right <= cr.left && cr.left - lr.right < 420) d = Math.abs(cy - ly) * 2 + (cr.left - lr.right);
          } else if (cr.top >= lr.top && cr.top - lr.bottom >= -8 && cr.top - lr.bottom < 340) {
            const cx = cr.left + cr.width / 2;
            if ((!isHeader || cx <= lr.right + 40) && cx >= lr.left - 180 && cx <= lr.right + 180) d = (cr.top - lr.bottom) + Math.abs(cx - (lr.left + lr.width/2)) * 0.5;
          }
          if (d < 9999) {
            if (looseLab) d += 60;
            if (numeric) {
              const tagLower = lab.tagName.toLowerCase();
              const isCol = tagLower === 'th' || !!lab.closest('th,[role="columnheader"]');
              if (isCol) d -= 120;
              // 步骤指向具体行/记录时，优先选择表格行内字段而不是表格外的全局/汇总字段。
              const inTable = !!(c.closest('tr,[role="row"],table,[role="table"]'));
              if (rowCtx && !inTable) d += 120;
            }
            if (best === null || d < best) best = d;
          }
        }
        if (best !== null) scored.push({best, c});
      }
      scored.sort((a, b) => a.best - b.best);
      const chosen = scored[Math.min(Math.max(0, pick), scored.length - 1)];
      if (!chosen) return '';
      const c = chosen.c;
      c.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
      return JSON.stringify({tag: c.tagName.toLowerCase(), id: c.id || ''});
    })()""" % (_json.dumps(label), int(index), "true" if is_num else "false", "true" if (is_num and row_ctx) else "false")
    # 同一标签行可能同时存在下拉类型（如 Discount 类型）和文本输入（数值）：
    # 非数值目标且存在匹配标签的原生 select 时，交给 choose_option。
    if not str(value or "").strip().replace(".", "", 1).isdigit():
        try:
            has_select = _ORIG_JS("""(() => {
              const label = %s;
              const norm = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[:：*＊]+/g, '').trim();
              const target = norm(label);
              const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
                return r.width > 3 && r.height > 3 && st.visibility !== 'hidden' && st.display !== 'none' && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
              const labels = [...document.querySelectorAll('label,th,span,div,p,dt,legend')].filter(el => {
                if (!el || !vis(el)) return false; const tag = el.tagName.toLowerCase();
                if (!['label','th','dt','legend'].includes(tag) && el.children.length > 0) return false;
                const t = norm(el.innerText || el.textContent);
                return t === target;
              });
              const dropControls = [...document.querySelectorAll('select,[role="combobox"],[aria-haspopup],[role="listbox"],[tabindex="0"],[class*="cursor-pointer"],[class*="listbox" i],[class*="combobox" i]')].filter(el => {
                const tag = el.tagName.toLowerCase();
                if (tag === 'input' || tag === 'textarea') return false;
                const role = String(el.getAttribute('role') || '').toLowerCase();
                if (role === 'switch' || role === 'checkbox' || el.type === 'checkbox') return false;
                if (tag === 'button' && !el.hasAttribute('aria-haspopup') && role !== 'combobox' && el.getAttribute('aria-expanded') === null) return false;
                if (el.getAttribute('tabindex') === '0' && !['select','button','div'].includes(tag)) return false;
                return vis(el);
              });
              for (const s of dropControls) {
                const sr = s.getBoundingClientRect(), sy = sr.top + sr.height/2;
                for (const lab of labels) {
                  const lr = lab.getBoundingClientRect(), ly = lr.top + lr.height/2;
                  if (Math.abs(sy - ly) <= 45 && sr.left >= lr.left - 120 && sr.left <= lr.right + 520) return true;
                }
              }
              return false;
            })()""" % _json.dumps(label))
            if has_select:
                selected = choose_option(label, value)
                if selected and ("已选择" in selected or "select ->" in selected):
                    return selected
        except Exception:
            pass
    info = None
    for _attempt in range(4):
        try:
            raw = _ORIG_JS(js_find)
            info = _json.loads(raw) if isinstance(raw, str) and raw else None
        except Exception:
            info = None
        if info:
            break
        _time.sleep(0.35)
    if not info:
        # 动态行/子表单可能尚未展开：尝试点击可见的 Add/Add Item/Add Row/添加 等按钮后再查找一次。
        try:
            add_js = """(() => {
              const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
              const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
                return r.width > 4 && r.height > 4 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
                  r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
              const rx = /^(add( item| row| line item)?|添加(项目|行|条目)?|新增(项目|行)?)$/;
              const btn = [...document.querySelectorAll('button,a,[role="button"]')].find(el => vis(el) && rx.test(norm(el.innerText || el.textContent)));
              if (!btn) return '';
              const r = btn.getBoundingClientRect();
              return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2});
            })()"""
            raw_add = _ORIG_JS(add_js)
            add_pos = _json.loads(raw_add) if isinstance(raw_add, str) and raw_add else None
            if add_pos:
                click_at_xy(float(add_pos["x"]), float(add_pos["y"]))
                _time.sleep(0.8)
                for _attempt in range(4):
                    raw = _ORIG_JS(js_find)
                    info = _json.loads(raw) if isinstance(raw, str) and raw else None
                    if info:
                        break
                    _time.sleep(0.35)
        except Exception:
            pass
    if not info:
        # 可能是原生 select / combobox 而不是文本输入框，交给通用下拉选择辅助。
        try:
            selected = choose_option(label, value)
            if selected and "未找到" not in selected:
                return selected
        except Exception:
            pass
        return "fill_field: 未找到字段 %s 的输入框" % label
    _time.sleep(0.25)
    try:
        after = None
        expr = """(() => {
          const label = %s, pick = %s, numeric = %s;
          const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
          const target = norm(label);
          const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
            return r.width > 4 && r.height > 4 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 && r.bottom > 0 && r.top < innerHeight && r.left < innerWidth && r.right > 0; };
          let controls = [...document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="submit"]):not([type="button"]), textarea')];
          if (numeric) controls = controls.filter(c => String(c.getAttribute('role') || '').toLowerCase() !== 'combobox' && !c.closest('[class*="react-select" i],[class*="combobox" i],[role="combobox"]'));
          const matchLabel = (v) => { const t = norm(v).replace(/[:：*＊]+/g, '').trim(); return t === target; };
          const matchLoose = (v) => {
            if (!numeric) return false;
            const t = norm(v).replace(/[:：*＊]+/g, '').trim();
            return !!t && t.length >= 3 && target.length >= 3 && (t.includes(target) || target.includes(t));
          };
          const matchAttr = (v) => {
            const t = norm(v);
            return !!t && (t === target || t.startsWith(target + ' ') || t.startsWith(target + '_') || t.endsWith('_' + target) || t.endsWith(' ' + target));
          };
          const matchAttrLoose = (v) => {
            if (!numeric) return false;
            const t = norm(v);
            return !!t && t.length >= 3 && target.length >= 3 && t.includes(target);
          };
          const labels = [...document.querySelectorAll('label,th,[role="columnheader"],span,div,p,dt,legend')];
          const scored = [];
          // Match at current scrolled state using same attr + geometry logic.
          for (const c of controls) {
            const attrVals = [c.getAttribute('aria-label'), c.getAttribute('placeholder'), c.getAttribute('name'), c.id, c.getAttribute('title')];
            const cl = c.labels && c.labels.length ? norm(c.labels[0].innerText).replace(/[:：*＊]+/g, '').trim() : '';
            let best = null;
            if (target && (attrVals.some(matchAttr) || cl === target)) best = 0;
            else if (target && (attrVals.some(matchAttrLoose))) best = 60;
            for (const lab of labels) {
              if (!lab) continue;
              const tag = lab.tagName.toLowerCase();
              if (!['label','th','dt','legend'].includes(tag) && lab.children.length > 0) continue;
              const labText = lab.innerText || lab.textContent;
              const exactLab = matchLabel(labText);
              const looseLab = !exactLab && matchLoose(labText);
              if (!exactLab && !looseLab) continue;
              const cell = lab.closest('th,[role="columnheader"]') || lab;
              const isHeader = !!lab.closest('th,[role="columnheader"]');
              const lr = cell.getBoundingClientRect(), cr = c.getBoundingClientRect();
              const cy = cr.top + cr.height/2, ly = lr.top + lr.height/2;
              let d = 9999;
              if (Math.abs(cy - ly) <= Math.max(36, cr.height)) {
                if (cr.left >= lr.left - 80 && cr.left <= lr.right + 40) d = Math.abs(cy - ly) * 2 + Math.max(0, cr.left - lr.right);
                else if (!isHeader && lr.right <= cr.left && cr.left - lr.right < 420) d = Math.abs(cy - ly) * 2 + (cr.left - lr.right);
              } else if (cr.top >= lr.top && cr.top - lr.bottom >= -8 && cr.top - lr.bottom < 340) {
                const cx = cr.left + cr.width / 2;
                if (cr.top >= lr.top && cr.top - lr.bottom >= -8 && cr.top - lr.bottom < 340 && (!isHeader || cx <= lr.right + 40) && cx >= lr.left - 180 && cx <= lr.right + 180) d = (cr.top - lr.bottom) + Math.abs(cx - (lr.left + lr.width/2)) * 0.5;
              }
              if (d < 9999) {
                if (looseLab) d += 60;
                if (numeric) {
                  const tagLower = lab.tagName.toLowerCase();
                  const isCol = tagLower === 'th' || !!lab.closest('th,[role="columnheader"]');
                  if (isCol) d -= 120;
                }
                if (best === null || d < best) best = d;
              }
            }
            if (best !== null) scored.push({best, c});
          }
          scored.sort((a, b) => a.best - b.best);
          const chosen = scored[Math.min(Math.max(0, pick), scored.length - 1)];
          if (!chosen || !vis(chosen.c)) return '';
          try { document.querySelectorAll('[data-reintest-fill]').forEach(e => e.removeAttribute('data-reintest-fill')); chosen.c.setAttribute('data-reintest-fill', '1'); } catch (e) {}
          const r = chosen.c.getBoundingClientRect();
          return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2, value: String(chosen.c.value || '')});
        })()""" % (_json.dumps(label), int(index), "true" if is_num else "false")
        raw2 = _ORIG_JS(expr)
        after = _json.loads(raw2) if isinstance(raw2, str) and raw2 else None
    except Exception:
        after = None
    if not after:
        return "fill_field: 字段 %s 已滚动但未处于可见区域" % label
    def _val_ok(actual, expected):
        a = str(actual or "").strip()
        e = str(expected or "").strip()
        if a.lower() == e.lower():
            return True
        try:
            from decimal import Decimal
            if Decimal(a.replace(",", "")) == Decimal(e.replace(",", "")):
                return True
        except Exception:
            pass
        return bool(e) and e.lower() in a.lower()
    if _val_ok(after.get("value"), value):
        try:
            _ORIG_JS("document.querySelectorAll('[data-reintest-fill]').forEach(e => e.removeAttribute('data-reintest-fill'))")
        except Exception:
            pass
        return "fill_field: 字段 %s 已为 %s" % (label, value)
    try:
        # 先关闭可能遮挡目标输入框的自动完成/标签下拉浮层，避免点击落在浮层上导致输入丢失。
        try:
            _orig_press("Escape", 0)
            _time.sleep(0.15)
        except Exception:
            pass
        click_at_xy(float(after["x"]), float(after["y"]), clicks=1)
        _time.sleep(0.1)
        # Select existing text (triple click) before typing replacement.
        click_at_xy(float(after["x"]), float(after["y"]), clicks=3)
        _time.sleep(0.1)
        def _marked_state():
            try:
                raw_st = _ORIG_JS("""(() => {
                  const el = document.querySelector('[data-reintest-fill="1"]');
                  if (!el) return '';
                  return JSON.stringify({focused: document.activeElement === el, value: String(el.value || '')});
                })()""")
                return _json.loads(raw_st) if isinstance(raw_st, str) and raw_st else None
            except Exception:
                return None
        def _force_focus_marked():
            try:
                _ORIG_JS("""(() => {
                  const el = document.querySelector('[data-reintest-fill="1"]');
                  if (!el) return false;
                  try { el.focus(); if (typeof el.select === 'function') el.select(); } catch (e) {}
                  return true;
                })()""")
                _CLICK_CTX["editable"] = _time.time()
            except Exception:
                pass
        st = _marked_state()
        if st is not None and not st.get("focused"):
            # 点击可能落在浮层/自动完成层上：先关闭浮层再重试点击，仍不行则直接聚焦目标输入框。
            try:
                _orig_press("Escape", 0)
                _time.sleep(0.15)
            except Exception:
                pass
            click_at_xy(float(after["x"]), float(after["y"]), clicks=1)
            _time.sleep(0.15)
            st = _marked_state()
            if st is not None and not st.get("focused"):
                _force_focus_marked()
        type_text(str(value))
        _time.sleep(0.35)
        def _value_ok(actual, expected):
            a = str(actual or "").strip()
            e = str(expected or "").strip()
            if a.lower() == e.lower():
                return True
            try:
                from decimal import Decimal
                if Decimal(a.replace(",", "")) == Decimal(e.replace(",", "")):
                    return True
            except Exception:
                pass
            return e.lower() in a.lower()
        st_after = _marked_state()
        if st_after is not None and not _value_ok(st_after.get("value"), value):
            _force_focus_marked()
            type_text(str(value))
            _time.sleep(0.35)
            st_after = _marked_state()
        if st_after is not None and not _value_ok(st_after.get("value"), value):
            try:
                _ORIG_JS("document.querySelectorAll('[data-reintest-fill]').forEach(e => e.removeAttribute('data-reintest-fill'))")
            except Exception:
                pass
            return "fill_field: 填写校验失败 %s 期望 %s 实际 %s（可能被浮层遮挡或框架状态未更新）" % (label, value, st_after.get("value"))
        # 如果输入后出现与目标值精确匹配的可选建议，点击该选项确认选择。
        option_pos = None
        try:
            opt_expr = """(() => {
              const want = %s;
              const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
              const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
                return r.width > 2 && r.height > 2 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
                  r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
              const hit = (el, r) => {
                const x = r.left + r.width/2, y = r.top + r.height/2;
                if (x < 4 || x > innerWidth - 4 || y < 4 || y > innerHeight - 4) return false;
                const top = document.elementFromPoint(x, y);
                return !!(top && (top === el || el.contains(top) || top.contains(el)));
              };
              let nodes = [...document.querySelectorAll('[role="option"],[role="menuitem"],li,div,span,p,button,a')].filter(el => {
                if (!vis(el)) return false;
                const t = norm(el.innerText || el.textContent);
                if (!(t === norm(want) || t.startsWith(norm(want)))) return false;
                const r = el.getBoundingClientRect();
                return r.width < 900 && r.height < 140;
              });
              nodes = nodes.map(el => {
                const parent = el.closest('[role="option"],[role="menuitem"],button,a,[tabindex],li') || el;
                return parent;
              }).filter((el, i, arr) => arr.indexOf(el) === i);
              if (!nodes.length) return '';
              nodes.sort((a,b) => { const ar=a.getBoundingClientRect(), br=b.getBoundingClientRect(); return ar.width*ar.height - br.width*br.height; });
              const target = nodes.find(el => { const r = el.getBoundingClientRect(); return hit(el, r); }) || nodes[0];
              const r = target.getBoundingClientRect();
              return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2});
            })()""" % _json.dumps(str(value))
            for _opt_try in range(16):
                raw3 = _ORIG_JS(opt_expr)
                option_pos = _json.loads(raw3) if isinstance(raw3, str) and raw3 else None
                if option_pos:
                    break
                _time.sleep(0.25)
        except Exception:
            option_pos = None
        # 行项目名称列按步骤语义决定是否接受产品建议：只有步骤明确要求选择/挑选产品
        # （choose/select/pick ... product/item 或 from the suggestions）时才点击建议项；
        # 普通“输入 item 名称”是自由文本，按 Tab 确认，避免误选/新建产品并自动带出描述。
        try:
            desc_now = str(_active_step_desc() or "")
            explicit_pick = bool(re.search(r"(choose|select|pick).{0,48}(product|item)|选择.{0,12}(产品|已有产品)|from the suggestions|从建议", desc_now, re.I))
            item_label = bool(re.search(r"^(item|product|product name|item name|name|项目|产品|名称)$", label.strip(), re.I))
            if option_pos and item_label and not explicit_pick:
                option_pos = None
        except Exception:
            pass
        if option_pos:
            try:
                _OPTION_TRUST[0] = True
                click_at_xy(float(option_pos["x"]), float(option_pos["y"]))
            finally:
                _OPTION_TRUST[0] = False
            _time.sleep(0.2)
            try:
                _ORIG_JS("document.querySelectorAll('[data-reintest-fill]').forEach(e => e.removeAttribute('data-reintest-fill'))")
            except Exception:
                pass
            return "fill_field: 已填写并选择 %s = %s" % (label, value)
        press_key("Tab")
        _time.sleep(0.1)
        try:
            _ORIG_JS("document.querySelectorAll('[data-reintest-fill]').forEach(e => e.removeAttribute('data-reintest-fill'))")
        except Exception:
            pass
        return "fill_field: 已填写 %s = %s" % (label, value)
    except Exception as exc:
        return "fill_field: 填写失败 %s" % str(exc)[:120]

def fill_fields(fields, index=None):
    results = []
    default_index = int(index) if index is not None else 0
    for item in fields or []:
        try:
            if isinstance(item, dict):
                label = item.get("label") or item.get("field") or ""
                value = item.get("value", "")
                item_index = int(item.get("index", default_index) or 0)
            else:
                label, value = item[0], item[1]
                item_index = int(item[2]) if len(item) > 2 else default_index
        except Exception:
            continue
        results.append(fill_field(label, value, index=item_index))
    return "\n".join(results)

