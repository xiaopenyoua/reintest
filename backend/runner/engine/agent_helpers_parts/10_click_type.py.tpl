# Wrap helpers so each UI action is recorded once and runs in the real REPL.
_orig_click = _H.click_at_xy
def click_at_xy(x, y, button="left", clicks=1):
    _JS_READS[0] = 0
    _SUPPRESS[0] += 1
    try:
        info = _at_point(x, y)
    finally:
        _SUPPRESS[0] -= 1
    if str((info or {}).get("tag") or "") == "select":
        raise RuntimeError("检测到原生 <select>：请改用 choose_option('字段标签','选项文本') 或通过 js() 设置 value 并派发 change 事件，不要用坐标点击原生下拉")
    if (info or {}).get("disabled"):
        raise RuntimeError("目标按钮/控件当前处于 disabled 状态，无法点击。请先只读检查并补齐页面所有必填字段与行项目（带 * 的必填项、客户/日期、行项目的名称/单价/数量等），再点击保存；不要重复点击 disabled 按钮。")
    # 表单填写期间误点面包屑/侧边栏导航保护：避免输入/选择后因元素索引过期误点导航离开表单。
    try:
        tag_nav = str((info or {}).get("tag") or "").lower()
        role_nav = str((info or {}).get("role") or "").lower()
        desc_nav = _active_step_desc()
        href_nav = str((info or {}).get("href") or "").split("?")[0].rstrip("/")
        name_nav = str((info or {}).get("name") or "").strip().lower()
        nav_names = {"invoices", "clients", "products", "quotes", "payments", "expenses", "settings", "tasks", "vendors", "projects", "reports", "dashboard"}
        is_nav_target = bool(re.match(r"^/(invoices|clients|products|quotes|payments|expenses|settings|tasks|vendors|projects|reports|dashboard)(/|$)", href_nav)) or (name_nav in nav_names and (tag_nav in ("a", "button") or role_nav in ("link", "button")))
        form_fill_step = bool(re.search(r"\b(create|add item|fill|enter|save|submit)\b|创建|填写|新增", desc_nav, re.I))
        list_lookup_step = bool(re.search(r"\b(filter|search|clear the filter|type)\b|筛选|过滤|搜索", desc_nav, re.I))
        wants_leave_form = bool(list_lookup_step and not form_fill_step)
        desc_norm = re.sub(r"\s+", " ", desc_nav or "").strip().lower()
        explicit_click = bool(name_nav and len(name_nav) >= 3 and name_nav in desc_norm)
        if desc_nav and is_nav_target and not wants_leave_form and not explicit_click and re.search(r"\b(create|enter|fill|add item|save|type)\b", desc_nav, re.I) and not re.search(r"\b(delete|remove|cleanup)\b|删除|清理", desc_nav, re.I):
            cur_path = str(_ORIG_JS("location.pathname") or "")
            if cur_path.endswith("/create") or "/create/" in cur_path or "/edit" in cur_path:
                raise RuntimeError(
                    "当前正在填写表单，请不要点击导航/面包屑/侧边栏离开（目的：%s）。请留在当前表单完成本步骤字段、行项目与 Save，再调用 finish。" % (name_nav or href_nav)
                )
    except RuntimeError:
        raise
    except Exception:
        pass
    # 复选框误点保护：当前步骤明确要求切换某个开关（switch X on/off）时，
    # 若点击的是其它复选框（例如发票行勾选框），阻止误取消勾选导致金额/关联丢失。
    try:
        tag_cb = str((info or {}).get("tag") or "").lower()
        role_cb = str((info or {}).get("role") or "").lower()
        desc_cb = _active_step_desc()
        m_sw = re.search(r"switch(?:es)?\s+([A-Za-z][A-Za-z0-9 /-]{1,30}?)\s+(on|off)", desc_cb or "", re.I)
        if tag_cb == "input" and role_cb == "checkbox" and m_sw:
            sw_name = m_sw.group(1).strip()
            near_txt = _ORIG_JS("""(() => {
              const e = document.elementFromPoint(%s, %s);
              if (!e) return '';
              let p = e;
              for (let i = 0; p && i < 5; i += 1, p = p.parentElement) {
                const t = String(p.innerText || p.textContent || '').replace(/\\s+/g, ' ').trim();
                if (t && t.length < 400 && p.querySelector && p.querySelector('input[type="checkbox"]')) return t.toLowerCase();
              }
              return '';
            })()""" % (float(x), float(y)))
            if sw_name.lower() not in str(near_txt or "").lower():
                raise RuntimeError(
                    "已阻止点击复选框：当前步骤要求切换的是“%s”开关，该复选框不是“%s”。请用 fill_field('%s','on/off') 点击对应开关，不要取消其它复选框（如发票行勾选）。"
                    % (sw_name, sw_name, sw_name)
                )
    except RuntimeError:
        raise
    except Exception:
        pass
    # 表格外/行内同名字段防误点：当步骤指向具体行/记录，而模型点击的是表格外
    # 的全局/汇总字段、且表格行内存在与字段名匹配的列时，提示改用行内对应列。
    try:
        desc_row = _active_step_desc() or ""
        if re.search(r"(this invoice|this item|this row|this record|for this|selected row|line item|\brow\b|该行|这张|本条|对应行|指定行|该记录)", desc_row, re.I):
            row_guard_raw = _ORIG_JS("""(() => {
              const px = %s, py = %s;
              const clicked = document.elementFromPoint(px, py);
              if (!clicked) return '';
              const tag = String(clicked.tagName || '').toLowerCase();
              if (!['input','textarea'].includes(tag)) return '';
              if (clicked.closest('tr,[role="row"],table,[role="table"]')) return '';
              const norm = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
              const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
                return r.width > 4 && r.height > 4 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01; };
              let ctx = [clicked.getAttribute('aria-label'), clicked.getAttribute('placeholder'), clicked.getAttribute('name'), clicked.id, clicked.getAttribute('title')].filter(Boolean).join(' ').toLowerCase();
              const cr = clicked.getBoundingClientRect();
              const cy = cr.top + cr.height / 2;
              const labs = [...document.querySelectorAll('label,span,div,p,dt')].filter(el => {
                if (!vis(el)) return false;
                const r = el.getBoundingClientRect();
                if (r.width > 480 || r.height > 80) return false;
                const t = norm(el.innerText || el.textContent);
                if (!t || t.length > 80) return false;
                const y = r.top + r.height / 2;
                const near = Math.abs(y - cy) <= 42 && (r.right <= cr.left + 40 ? cr.left - r.right <= 360 : r.left - cr.right <= 40);
                return near;
              });
              ctx += ' ' + labs.slice(0, 6).map(el => norm(el.innerText || el.textContent)).join(' ');
              ctx = norm(ctx);
              if (!ctx) return '';
              const heads = [...document.querySelectorAll('th,[role="columnheader"]')].filter(el => {
                if (!vis(el)) return false;
                const t = norm(el.innerText || el.textContent);
                return t.length >= 3 && t.length <= 40 && ctx.includes(t);
              });
              const inputs = [...document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]),textarea')].filter(vis);
              for (const h of heads) {
                const ht = norm(h.innerText || h.textContent);
                const hr = h.getBoundingClientRect();
                for (const c of inputs) {
                  if (c === clicked) continue;
                  if (!c.closest('tr,[role="row"],table,[role="table"]')) continue;
                  const r = c.getBoundingClientRect();
                  const sameCol = Math.abs((r.left + r.width / 2) - (hr.left + hr.width / 2)) <= 260 && r.left >= hr.left - 140 && r.right <= hr.right + 140;
                  const below = r.top >= hr.bottom - 8 && r.top - hr.bottom <= 420;
                  if (sameCol && below) return JSON.stringify({header: (h.innerText || '').replace(/\s+/g, ' ').trim(), tag: tag});
                }
              }
              return '';
            })()""" % (float(x), float(y)))
            row_guard = json.loads(row_guard_raw) if isinstance(row_guard_raw, str) and row_guard_raw else None
            if row_guard and row_guard.get("header"):
                raise RuntimeError(
                    "检测到点击的是表格外的字段，而当前步骤指向具体行/记录且表格行内存在对应列「%s」；请改为点击/填写表格行内该列（可用 fill_field('%s', 值, index=行号)），不要填写表格外字段。"
                    % (row_guard["header"], row_guard["header"])
                )
    except RuntimeError:
        raise
    except Exception:
        pass
    # 下拉选项保护：1) 已选中的选项再次点击（含点击选项子元素）会清空选择，直接关闭并视为已选中；
    # 2) 步骤未要求的短选项禁止误点（如 Payment Type 误点 Alipay/Carte Blanche）。
    try:
        opt_raw = _ORIG_JS("""(() => {
          const e = document.elementFromPoint(%s, %s);
          const o = e && e.closest('[role="option"],[role="menuitem"]');
          if (!o) return '';
          return JSON.stringify({
            text: String(o.innerText || o.textContent || '').replace(/\s+/g, ' ').trim(),
            selected: !!(o.getAttribute('aria-selected') === 'true' || o.getAttribute('aria-checked') === 'true')
          });
        })()""" % (float(x), float(y)))
        opt_info = json.loads(opt_raw) if isinstance(opt_raw, str) and opt_raw else None
        if opt_info:
            opt_txt = str(opt_info.get("text") or "")
            opt_norm = re.sub(r"\s+", " ", opt_txt).strip().lower()
            if not _OPTION_TRUST[0]:
                desc_opt = _active_step_desc()
                desc_norm = re.sub(r"\s+", " ", str(desc_opt or "")).strip().lower()
                allowed_filter = ("active", "deleted", "archived", "all", "active, archived, deleted", "active, deleted", "active, archived")
                quoted_vals = [re.sub(r"\s+", " ", q).strip().lower() for q in re.findall(r'["\']([^"\']{2,})["\']', desc_norm)]
                opt_matches_step = bool(opt_norm and (opt_norm in desc_norm or any(opt_norm.startswith(q) or q.startswith(opt_norm) for q in quoted_vals)))
                if desc_norm and opt_norm and 2 <= len(opt_norm) <= 60 and not opt_matches_step and opt_norm not in allowed_filter:
                    raise RuntimeError(
                        "已阻止点击选项“%s”：当前步骤并未要求该选项。请按当前步骤文本选择正确选项（下拉可用 choose_option('字段','选项文本')）：%s"
                        % (opt_txt, str(desc_opt)[:180])
                    )
            if opt_info.get("selected"):
                try:
                    _orig_press("Escape", 0)
                except Exception:
                    pass
                _emit({"op": "click", "x": x, "y": y, "element": info, "ok": True, "skipped": "already-selected", "ts": time.time()})
                return True
    except RuntimeError:
        raise
    except Exception:
        pass
    # 通用保存守卫：当前步骤明确要求先填写/选择/修改的值或开关尚未出现在页面上时，
    # 阻止提前点击 Save，避免保存出错误金额/数据后表单不可再修改。
    try:
        if _is_save_target(info):
            desc = _active_step_desc()
            if desc:
                missing_req = _step_missing_values(desc)
                if missing_req:
                    try:
                        _emit({"op": "save_guard_blocked", "missing": missing_req, "ts": time.time()})
                    except Exception:
                        pass
                    raise RuntimeError(
                        "已阻止点击 Save：当前步骤要求的值/开关尚未在页面上确认（%s）。请先填写/选择/切换并核对页面上的实际值后再点击 Save。"
                        % "、".join(missing_req)
                    )
    except RuntimeError:
        raise
    except Exception:
        pass
    _SUPPRESS[0] += 1
    try:
        result = _orig_click(x, y, button=button, clicks=clicks)
    except Exception as exc:
        _SUPPRESS[0] -= 1
        _emit({"op": "click", "x": x, "y": y, "element": info, "ok": False, "error": str(exc)[:300], "ts": time.time()})
        raise
    finally:
        if _SUPPRESS[0] > 1:
            _SUPPRESS[0] -= 1
    _SUPPRESS[0] -= 1
    # 点击非输入控件后，真实浏览器会把焦点从旧输入框移开；显式 blur 避免后续
    # type_text 误写入之前聚焦的旧输入框（如把行项目文本写进客户搜索框）。
    try:
        if info is not None:
            role = str((info or {}).get("role") or "")
            tag = str((info or {}).get("tag") or "")
            if role in ("textbox", "combobox", "checkbox", "radio") or tag in ("input", "textarea", "select"):
                _CLICK_CTX["editable"] = time.time()
            else:
                _CLICK_CTX["other"] = time.time()
                # 仅点击按钮/链接时清焦点；点击自定义下拉/选项的 div 时不要 blur，否则会立刻关闭选项列表。
                if tag in ("button", "a", "p", "span", "li") or role in ("button", "link"):
                    _ORIG_JS("(() => { const a = document.activeElement; if (a && a !== document.body && typeof a.blur === 'function') a.blur(); return true; })()")
    except Exception:
        pass
    _emit({"op": "click", "x": x, "y": y, "element": info, "ok": True, "ts": time.time()})
    return result
_H.click_at_xy = click_at_xy

_orig_type = _H.type_text
def type_text(text):
    _JS_READS[0] = 0
    _SUPPRESS[0] += 1
    try:
        info = _focused()
    finally:
        _SUPPRESS[0] -= 1
    try:
        editable_focus = _ORIG_JS("""(() => {
          const el = document.activeElement;
          if (!el) return false;
          const tag = String(el.tagName || '').toLowerCase();
          const role = String(el.getAttribute('role') || '').toLowerCase();
          return tag === 'input' || tag === 'textarea' || tag === 'select' || !!el.isContentEditable ||
            role === 'textbox' || role === 'combobox' || role === 'searchbox';
        })()""")
        if str(editable_focus).strip().lower() not in ("true", "1"):
            info_check = info or {}
            raise RuntimeError(
                "type_text 已阻止：当前焦点不在输入框（%s %s），请先点击目标输入框或使用 fill_field 后再输入"
                % (info_check.get("role") or info_check.get("tag") or "未知", info_check.get("name") or "")
            )
        if _CLICK_CTX["other"] > _CLICK_CTX["editable"]:
            role = str((info or {}).get("role") or "")
            tag = str((info or {}).get("tag") or "")
            if role in ("textbox", "combobox") or tag in ("input", "textarea"):
                existing = _ORIG_JS("document.activeElement ? String(document.activeElement.value || '') : ''")
                if isinstance(existing, str) and existing.strip():
                    raise RuntimeError("type_text 已阻止：当前焦点仍在旧输入框（已有内容），请先点击目标输入框或使用 fill_field 后再输入")
    except RuntimeError:
        raise
    except Exception:
        pass
    _SUPPRESS[0] += 1
    try:
        # 输入前若焦点输入框已有旧值，先全选旧内容再输入，避免 100 追加到 300 变成 300100。
        if isinstance(text, str) and text:
            try:
                _ORIG_JS("""(() => {
                  const el = document.activeElement;
                  if (!el) return false;
                  const tag = String(el.tagName || '').toLowerCase();
                  if (tag === 'input' || tag === 'textarea') {
                    const val = String(el.value || '');
                    if (val) {
                      try { el.focus(); el.select(); } catch (e) { try { el.setSelectionRange(0, val.length); } catch (e2) {} }
                    }
                    return true;
                  }
                  if (el.isContentEditable) {
                    const r = document.createRange(); r.selectNodeContents(el);
                    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
                    return true;
                  }
                  return false;
                })()""")
            except Exception:
                pass
        # 使用真实逐字符键盘事件输入，确保 React/Vue/HeadlessUI 受控输入和远程搜索（combobox）正确更新；
        # Input.insertText 对框架状态不可靠（界面有值但状态为空，导致 Save disabled / 选项不加载）。
        if text is None:
            result = _orig_type(text)
        else:
            text_str = str(text)
            for ch in text_str:
                if ch == "\n":
                    _orig_press("Enter", 0)
                else:
                    _orig_press(ch, 0)
                # 给受控/格式化输入框（金额、数字掩码）留出逐字符状态更新时间。
                time.sleep(0.03)
            result = True
        try:
            _ORIG_JS("(() => { const el = document.activeElement; if (el) { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } return true; })()")
        except Exception:
            pass
        # 在 combobox/搜索下拉输入后自动选择精确匹配（或前缀匹配）的可见 option，
        # 避免只输入文字未选中导致框架状态为空（Save disabled / 后续选项未联动）。
        try:
            _role_now = str((info or {}).get("role") or "") if info else ""
            _step_desc_now = str(_active_step_desc() or "")
            _free_text_step = bool(re.search(r"free text|自由文本|do not create a new product|不创建.{0,4}(新产品|产品)", _step_desc_now, re.I))
            _skip_autoselect = False
            try:
                _in_table = _ORIG_JS("""(() => {
                  const el = document.activeElement;
                  if (!el) return false;
                  if (el.closest('tr,[role="row"],table,[role="table"]')) return true;
                  const r = el.getBoundingClientRect();
                  const cx = r.left + r.width / 2;
                  const headers = [...document.querySelectorAll('th,[role="columnheader"]')].filter(h => {
                    const hr = h.getBoundingClientRect(); const st = getComputedStyle(h);
                    return hr.width > 4 && hr.height > 4 && st.display !== 'none' && st.visibility !== 'hidden' &&
                      Math.abs((hr.left + hr.width / 2) - cx) <= 220 && hr.bottom <= r.top + 40 && r.top - hr.bottom <= 420;
                  });
                  return headers.length > 0;
                })()""")
                _in_table_flag = str(_in_table).strip().lower() in ("true", "1")
            except Exception:
                _in_table_flag = False
            _select_product_step = bool(re.search(r"(choose|select|pick).{0,48}(product|item)|选择.{0,12}(产品|产品名|已有产品)|已有产品|from the suggestions", _step_desc_now, re.I))
            if _free_text_step or (_in_table_flag and not _select_product_step):
                _skip_autoselect = True
            if _role_now in ("combobox", "textbox", "searchbox") and isinstance(text, str) and text.strip() and not _skip_autoselect:
                want_json = json.dumps(text.strip())
                _wait_rounds = 20 if _role_now == "combobox" else 10
                for _wait in range(_wait_rounds):
                    time.sleep(0.3 if _role_now == "combobox" else 0.25)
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
                      const nodes = [...document.querySelectorAll('[role="option"],[role="menuitem"],li')].filter(el => {
                        if (!vis(el)) return false;
                        const t = norm(el.innerText || el.textContent);
                        if (!(t === norm(want) || t.startsWith(norm(want)))) return false;
                        const r = el.getBoundingClientRect();
                        return r.width < 900 && r.height < 120 && hit(el, r);
                      });
                      if (!nodes.length) return '';
                      nodes.sort((a,b) => { const ar=a.getBoundingClientRect(), br=b.getBoundingClientRect(); return ar.width*ar.height - br.width*br.height; });
                      const r = nodes[0].getBoundingClientRect();
                      return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2});
                    })()""" % want_json
                    raw_opt = _ORIG_JS(opt_expr)
                    if isinstance(raw_opt, str) and raw_opt:
                        pos = json.loads(raw_opt)
                        _OPTION_TRUST[0] = True
                        try:
                            click_at_xy(float(pos["x"]), float(pos["y"]))
                        finally:
                            _OPTION_TRUST[0] = False
                        time.sleep(0.15)
                        try:
                            still_open = _ORIG_JS("(() => !!document.querySelector('[role=\"listbox\"],[role=\"option\"]'))()")
                            if str(still_open).strip().lower() in ("true", "1"):
                                _orig_press("Escape", 0)
                                time.sleep(0.1)
                        except Exception:
                            pass
                        break
        except Exception:
            pass
        try:
            # Focus may only settle after the click dispatch; capture the real
            # focused input for accurate replay locators when the pre-check
            # still saw body/document.
            if not info or not info.get("role") or info.get("tag") == "body":
                after_info = _focused()
                if after_info and after_info.get("role") and after_info.get("tag") != "body":
                    info = after_info
        except Exception:
            pass
    except Exception as exc:
        _SUPPRESS[0] -= 1
        _emit({"op": "input", "text": _safe_text(text), "text_len": len(str(text or "")), "element": info, "ok": False, "error": str(exc)[:300], "ts": time.time()})
        raise
    finally:
        if _SUPPRESS[0] > 1:
            _SUPPRESS[0] -= 1
    _SUPPRESS[0] -= 1
    _emit({"op": "input", "text": _safe_text(text), "text_len": len(str(text or "")), "element": info, "ok": True, "ts": time.time()})
    return result
_H.type_text = type_text

_orig_fill = _H.fill_input
def fill_input(selector, text, clear_first=True, timeout=0.0):
    _JS_READS[0] = 0
    _SUPPRESS[0] += 1
    try:
        info = _by_selector(selector)
    finally:
        _SUPPRESS[0] -= 1
    _SUPPRESS[0] += 1
    try:
        result = _orig_fill(selector, text, clear_first=clear_first, timeout=timeout)
    except Exception as exc:
        _SUPPRESS[0] -= 1
        _emit({"op": "input", "selector": selector, "text": _safe_text(text), "text_len": len(str(text or "")), "element": info, "ok": False, "error": str(exc)[:300], "ts": time.time()})
        raise
    finally:
        if _SUPPRESS[0] > 1:
            _SUPPRESS[0] -= 1
    _SUPPRESS[0] -= 1
    _emit({"op": "input", "selector": selector, "text": _safe_text(text), "text_len": len(str(text or "")), "element": info, "ok": True, "ts": time.time()})
    return result
_H.fill_input = fill_input

_SAFE_KEYS = {"Enter","Tab","Escape","Backspace","Delete","ArrowLeft","ArrowUp","ArrowRight","ArrowDown","Home","End","PageUp","PageDown"," "}
_orig_press = _H.press_key
def _normalize_modifiers(modifiers):
    if isinstance(modifiers, bool):
        return 0
    if isinstance(modifiers, int):
        return modifiers
    if isinstance(modifiers, (list, tuple, set)):
        modifiers = " ".join(str(x) for x in modifiers)
    text = str(modifiers or "").lower().replace("+", " ")
    bits = 0
    for token in text.replace(",", " ").split():
        if token in ("alt", "option", "1"):
            bits |= 1
        elif token in ("ctrl", "control", "2"):
            bits |= 2
        elif token in ("meta", "cmd", "command", "super", "4"):
            bits |= 4
        elif token in ("shift", "8"):
            bits |= 8
    return bits

def press_key(key, modifiers=0):
    _JS_READS[0] = 0
    key = str(key or "")
    modifiers = _normalize_modifiers(modifiers)
    if "+" in key and len(key) > 1:
        parts = [p.strip() for p in key.split("+") if p.strip()]
        if parts:
            key = parts[-1]
            modifiers |= _normalize_modifiers(" ".join(parts[:-1]))
    if _SUPPRESS[0] > 0:
        return _orig_press(key, modifiers)
    # 在已聚焦的可搜索下拉/自动完成输入框中按 Enter：等待选项异步加载，
    # 若出现与输入值匹配的可见 option，直接点击该 option 完成选择，避免过早 Enter 无效。
    if key == "Enter" and modifiers == 0:
        try:
            focused = _focused() or {}
            role = str(focused.get("role") or "")
            tag = str(focused.get("tag") or "")
            if role in ("textbox", "combobox") or tag in ("input", "textarea"):
                typed = _ORIG_JS("document.activeElement && document.activeElement.value ? String(document.activeElement.value) : ''")
                if isinstance(typed, str) and typed.strip():
                    want = typed.strip()
                    for _wait in range(8):
                        time.sleep(0.25)
                        expr = """(() => {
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
                          const nodes = [...document.querySelectorAll('[role="option"],[role="menuitem"],li,div,span')].filter(el => {
                            if (!vis(el)) return false;
                            const t = norm(el.innerText || el.textContent);
                            if (!(t === norm(want) || t.startsWith(norm(want)))) return false;
                            const r = el.getBoundingClientRect();
                            return r.width < 900 && r.height < 120 && hit(el, r);
                          });
                          if (!nodes.length) return '';
                          nodes.sort((a,b) => { const ar=a.getBoundingClientRect(), br=b.getBoundingClientRect(); return ar.width*ar.height - br.width*br.height; });
                          const r = nodes[0].getBoundingClientRect();
                          return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2});
                        })()""" % json.dumps(want)
                        raw_opt = _ORIG_JS(expr)
                        if isinstance(raw_opt, str) and raw_opt:
                            pos = json.loads(raw_opt)
                            _OPTION_TRUST[0] = True
                            try:
                                click_at_xy(float(pos["x"]), float(pos["y"]))
                            finally:
                                _OPTION_TRUST[0] = False
                            time.sleep(0.2)
                            return None
                    # 没有精确匹配 option 时，若当前是 combobox 下拉，按 ArrowDown+Enter 选择首个过滤结果。
                    if role == "combobox":
                        _orig_press("ArrowDown", 0)
                        time.sleep(0.15)
                        _orig_press("Enter", 0)
                        time.sleep(0.2)
                        return None
        except Exception:
            pass
    _SUPPRESS[0] += 1
    try:
        info = _focused()
    finally:
        _SUPPRESS[0] -= 1
    _SUPPRESS[0] += 1
    try:
        result = _orig_press(key, modifiers)
    except Exception as exc:
        _SUPPRESS[0] -= 1
        _emit({"op": "press", "key": key if key in _SAFE_KEYS else "字符键", "element": info, "ok": False, "error": str(exc)[:300], "ts": time.time()})
        raise
    finally:
        if _SUPPRESS[0] > 1:
            _SUPPRESS[0] -= 1
    _SUPPRESS[0] -= 1
    _emit({"op": "press", "key": key if key in _SAFE_KEYS else "字符键", "element": info, "ok": True, "ts": time.time()})
    return result
_H.press_key = press_key

_orig_scroll = _H.scroll
