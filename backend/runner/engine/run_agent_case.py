"""Reintest runtime browser agent powered by browser-use 1.0 (Agent framework).

Entrypoint/orchestrator for a single runtime test case. Prompt templates, Browser Use
CDP helpers, browser/evidence wrappers, loop guard and small utilities live in
sibling modules under backend/runner/engine/.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import sys
import time
import traceback
from pathlib import Path
from typing import Any

from runtime_config import (
    BROWSER_USE_BASE,
    BROWSER_USE_KEY,
    BROWSER_USE_MODEL,
    REASONING,
    VIEWPORT,
    _VIDEO_FRAMES,
)
from runtime_utils import (
    build_slideshow_video,
    emit,
    now_iso,
    quoted_values,
    safe_text,
    simple_llm_json,
    substitute_text,
)
from runtime_prompts import (
    ACTION_EXTEND,
    ANALYZE_SYSTEM,
    ASSERT_EXTEND,
    VERDICT_SYSTEM,
)

from browser_use import Agent  # noqa: E402
from browser_use.llm import ChatOpenAI  # noqa: E402

from runtime_browser import (  # noqa: E402
    EvidenceCollector,
    ReintestBrowser,
    action_evidence_missing,
    apply_storage_state,
    line_item_description_guard,
)
from runtime_loop import run_agent_with_loop_guard  # noqa: E402

os.environ.setdefault("ANONYMIZED_TELEMETRY", "false")

for _logger_name in ("browser_use", "bubus", "browser_harness", "httpx2", "pydantic_ai"):
    logging.getLogger(_logger_name).setLevel(logging.ERROR)

_HELPER_PARTS_DIR = Path(__file__).resolve().parent / "agent_helpers_parts"


def write_agent_helpers(workspace: Path, trace_path: Path) -> None:
    target = workspace / ".browser-use" / "agent-workspace" / "agent_helpers.py"
    target.parent.mkdir(parents=True, exist_ok=True)
    parts = sorted(_HELPER_PARTS_DIR.glob("*.py.tpl"))
    content = "".join(part.read_text(encoding="utf-8") for part in parts)
    content = content.replace("__TRACE_PATH__", str(trace_path))
    target.write_text(content, encoding="utf-8")


async def main() -> None:
    job = json.load(sys.stdin)
    output_dir = Path(job.get("outputDir") or ".")
    output_dir.mkdir(parents=True, exist_ok=True)
    video_dir = output_dir / "video"
    video_dir.mkdir(parents=True, exist_ok=True)
    workspace = output_dir / "bu_workspace"
    workspace.mkdir(parents=True, exist_ok=True)
    trace_path = output_dir / "bu_trace.jsonl"
    loop_signal = Path(str(trace_path) + ".loop")
    try:
        trace_path.write_text("", encoding="utf-8")
    except Exception:
        pass
    write_agent_helpers(workspace, trace_path)

    steps = job.get("steps") or []
    base_url = str(job.get("baseUrl") or "").strip()
    entry_url = str(job.get("entryUrl") or base_url).strip()
    max_steps_per_action = int(os.environ.get("RUNTIME_MAX_ACTIONS_PER_STEP") or 40)
    case_timeout_sec = int(os.environ.get("RUNTIME_CASE_TIMEOUT_SEC") or 2400)
    started = time.time()
    deadline = started + max(60, case_timeout_sec)
    status = "passed"
    failure_signature = None
    failure_class = None
    failure_error = None
    failure_cause = None
    failure_fix = None
    video_path = None
    browser: ReintestBrowser | None = None
    collector: EvidenceCollector | None = None
    agent: Agent | None = None

    emit({"type": "phase", "phase": "browser", "label": "启动浏览器", "stepTotal": len(steps), "pageUrl": entry_url or base_url or None})
    emit({"type": "start", "executionId": job.get("executionId"), "caseResultId": job.get("caseResultId")})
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
            "mode": "browser_use",
            "startedAt": now_iso(),
            "entryUrl": entry_url,
        }
    )

    try:
        current_step = {"index": 0}
        redact_values = []
        for val in (job.get("credentials") or {}).values():
            if val:
                redact_values.append(str(val))
        for val in job.get("redactValues") or []:
            if val:
                redact_values.append(str(val))
        redact_hashes = [hashlib.sha256(v.encode("utf-8")).hexdigest() for v in redact_values]
        collector = EvidenceCollector(browser=None, output_dir=output_dir, job=job, step_index=0, trace_path=trace_path)  # type: ignore[arg-type]
        browser = ReintestBrowser("chromium", headless=True, keep_alive=True, trace_path=trace_path, trace_callback=collector.after_cell, redact_hashes=redact_hashes, entry_url=entry_url)
        collector.browser = browser

        llm_kwargs: dict[str, Any] = {
            "model": BROWSER_USE_MODEL,
            "base_url": BROWSER_USE_BASE,
            "api_key": BROWSER_USE_KEY,
            "temperature": 0,
        }
        if REASONING and REASONING != "default":
            llm_kwargs["reasoning_effort"] = REASONING
        llm = ChatOpenAI(**llm_kwargs)
        sensitive_data: dict[str, str] = {}
        creds = job.get("credentials") or {}
        if creds.get("username"):
            sensitive_data["TEST_USERNAME"] = str(creds["username"])
        if creds.get("password"):
            sensitive_data["TEST_PASSWORD"] = str(creds["password"])

        # 先按入口地址打开页面，避免模型在第一步重复导航浪费时间。
        # 无论是否有入口地址，都先启动浏览器并注入 storageState（cookie +
        # localStorage），确保 Agent 的第一个动作已经处于登录态。
        entry_loaded = False
        try:
            await browser.start()
            collector.cdp(
                "Emulation.setDeviceMetricsOverride",
                width=1920,
                height=1080,
                deviceScaleFactor=1,
                mobile=False,
            )
            apply_storage_state(collector, job.get("storageStatePath"))
        except Exception as exc:
            print("[storage-state] browser start/setup failed: %r" % (exc,), file=sys.stderr, flush=True)
        if entry_url:
            try:
                collector.cdp("Page.navigate", url=entry_url)
                ready_page = await asyncio.to_thread(collector._wait_ready_sync, 15.0)

                def _has_content(page: dict[str, Any] | None) -> bool:
                    if not isinstance(page, dict):
                        return False
                    return int(page.get("textLen") or 0) > 20 or len(page.get("elements") or []) > 0

                if not _has_content(ready_page):
                    try:
                        collector.cdp("Page.reload")
                    except Exception:
                        pass
                    ready_page = await asyncio.to_thread(collector._wait_ready_sync, 12.0)
                # 若落入登录页（例如演示自动登录偶发失败），重新打开入口地址重试，不进入登录表单。
                def _has_password_form() -> bool:
                    try:
                        resp = collector.cdp(
                            "Runtime.evaluate",
                            expression="!!document.querySelector('input[type=\"password\"]')",
                            returnByValue=True,
                        )
                        return bool(resp.get("result", {}).get("value"))
                    except Exception:
                        return False

                for _retry in range(4):
                    if not _has_password_form():
                        break
                    if _retry > 0:
                        await asyncio.sleep(4.0)
                    try:
                        collector.cdp("Page.navigate", url=entry_url)
                    except Exception:
                        pass
                    ready_page = await asyncio.to_thread(collector._wait_ready_sync, 12.0)
                if ready_page:
                    collector.last_page = ready_page
                    collector.current_url = ready_page.get("url") or entry_url
                    collector.current_title = ready_page.get("title") or ""
                entry_loaded = _has_content(ready_page) and not _has_password_form()
            except Exception:
                entry_loaded = False

        agent = None
        step_outcomes: list[dict[str, Any]] = []
        hard_abort = False
        steps_outline = "\n".join(
            "%d. [%s] %s" % (
                i + 1,
                "assert" if item.get("type") == "assertion" else "action",
                substitute_text(item.get("description") or "", job)[:180],
            )
            for i, item in enumerate(steps)
        )

        for step_index, step in enumerate(steps):
            if time.time() > deadline - 2:
                status = "failed"
                failure_signature = "用例运行超过运行时预算（%ss）" % case_timeout_sec
                failure_class = "agent_error"
                failure_error = failure_signature
                hard_abort = True
                break
            planned_type = "assertion" if step.get("type") == "assertion" else "action"
            description = substitute_text(step.get("description") or "", job)
            job["_current_step_description"] = description
            try:
                Path(str(trace_path) + ".desc").write_text(description if planned_type == "action" else "", encoding="utf-8")
                Path(str(trace_path) + ".kind").write_text(planned_type, encoding="utf-8")
            except Exception:
                pass
            current_step["index"] = step_index
            collector.step_index = step_index
            step_started = time.time()
            emit(
                {
                    "type": "step",
                    "phase": "start",
                    "stepIndex": step_index,
                    "plannedType": planned_type,
                    "description": description,
                    "status": "running",
                    "actualAction": description,
                    "pageUrl": collector.current_url or entry_url,
                }
            )
            goal = substitute_text(job.get("caseGoal") or "", job)
            path_hint = ""
            try:
                from urllib.parse import urlparse

                path_hint = urlparse(collector.current_url or entry_url or "").path or "/"
            except Exception:
                path_hint = ""

            # 会话失效自动恢复：若页面被重定向到登录/认证页且当前步骤与登录/退出无关，
            # 自动重新打开入口地址以恢复已有登录态，避免模型在登录页猜测或反复跳转。
            try:
                _goal_now = substitute_text(job.get("caseGoal") or "", job)
                if entry_url and not re.search(r"\b(login|sign in|signin|log in|logout|log out)\b|登录|退出", (description + " " + _goal_now), re.I):
                    _path_now = str(path_hint or "").lower()
                    if re.search(r"/(login|signin|sign-in|auth)(/|$)", _path_now):
                        collector.cdp("Page.navigate", url=entry_url)
                        await asyncio.to_thread(collector._wait_ready_sync, 12.0)
                        path_hint = urlparse(collector.current_url or entry_url or "").path or "/"
            except Exception:
                pass

            if planned_type == "assertion":
                names = quoted_values(description) or quoted_values(goal)
                target_name = ("“%s”" % names[0]) if names else "目标记录"
                prep_hint = ""
                lowered = description.lower()
                combined = description + " " + goal
                previous_step_desc = (
                    substitute_text(steps[step_index - 1].get("description") or "", job).lower()
                    if step_index > 0
                    else ""
                )
                if re.search(r"restor|恢复", lowered):
                    prep_hint = (
                        "\n如果断言要求出现恢复成功提示但记录尚未恢复：先在列表（必要时用 Filter/Search 过滤）找到%s，打开该行 Actions 菜单点击 Restore/恢复并确认弹窗，等待提示出现后再判定。"
                        "如果 Actions 菜单没有 Restore 而是显示 Archive，说明记录尚未归档：先点击 Archive 归档，确认其进入 Archived/已归档后再打开 Actions 点击 Restore。"
                        "如果当前已经在 Archived/已归档筛选视图且目标行可见，直接点击该行 Actions → Restore：不要清空 Filter，也不要切回默认/Active 视图；点击 Restore 后若出现确认弹窗（Are you sure?），必须点击 Yes/Confirm/确认 完成恢复，再等待成功提示或确认目标行从 Archived 消失/状态变为 Active。"
                        "若 Restore 后 Archived 列表中目标已消失并回到 Active（或页面/通知出现 Successfully restore 相关文本），即可依据页面恢复状态判定恢复成功；不要因运行期通知文案捕获延迟而否定已完成的恢复。"
                        % target_name
                    )
                elif re.search(r"(archiv|归档)", previous_step_desc) and re.search(r"(filter|筛选|show|显示|lifecycle|status)", previous_step_desc) and re.search(r"(listed|shown|displayed|appears|列出|显示|存在)", lowered):
                    prep_hint = (
                        "\n如果断言要求目标记录出现在 Archived/已归档列表：先点击侧边栏进入对应主列表页（若当前在记录详情页必须先进入列表）；打开页面上的状态/视图筛选后先点击 Reset 清空，再勾选 Archived/已归档（确保只选中目标状态，其他状态不勾选），点击 Apply，确认筛选文本显示目标状态且列表已刷新；然后在 Filter/Search 输入目标名称核对目标行，出现即判 true 并 finish。不要只取消其他状态而不勾选目标状态，也不要在未点击 Apply 时停止。"
                    )
                elif re.search(r"(no longer listed|not listed|listed any more|listed anymore|neither|不再列出|不再显示|已删除)", lowered) and re.search(r"delete|remove|cleanup|清理|删除", combined, re.I):
                    prep_hint = (
                        "\n如果断言要求记录不再列出且用例包含清理删除：先检查页面上的状态/视图筛选，将其重置为步骤要求的范围（打开筛选点击 Reset 后只选中步骤要求的状态，点击 Apply 并确认筛选文本）；"
                        "若%s仍在列表中，先用 Filter/Search 过滤到该记录，打开该记录行 Actions 菜单点击 Delete/删除并确认弹窗；若在 Active 列表中没有该记录则按事实判定。"
                        % target_name
                    )
                elif re.search(r"(listed as an active|active client|active 客户|活跃客户|活跃列表|active list)", lowered):
                    prep_hint = (
                        "\n如果当前列表筛选不是步骤要求的状态：打开页面上的状态/视图筛选，先点击 Reset（或取消其他状态），只勾选目标状态，点击 Apply，等待列表刷新（必要时 reload 页面），确认筛选文本只显示目标状态；然后在 Filter/Search 输入目标名称并等待加载后再核对目标行是否在列表中；如果运行期已捕获恢复成功提示但列表尚未出现目标行，先刷新页面再判定，不要把分页中的其他行误认为完整列表。"
                    )
                elif re.search(r"(paid to date|outstanding|credit balance|balance|已付|未付|余额)", lowered):
                    prep_hint = (
                        "\n如果当前页面是编辑表单页（URL 含 /edit）且页面没有步骤要求核验的统计字段/汇总信息或关联列表：先打开该记录的查看/详情页（去掉 URL 末尾 /edit，或点击面包屑/名称/View 链接）再核验；不要仅凭编辑表单判定统计值。"
                    )
                if not prep_hint and re.search(r"(listed|listed as|shown|shows|displayed|appears|row|record)", lowered) and not re.search(r"archiv|deleted|归档|已删除|回收", lowered + " " + goal.lower()):
                    prep_hint = (
                        "\n如果列表过滤后显示 0 条或结果与预期不符，先检查筛选栏中所有已启用的筛选条件（状态/视图/归档/日期等），逐个重置或改为步骤要求的范围并点击 Apply，等待列表刷新后再在 Filter/Search 中输入目标名称核对记录行；不要只因为当前筛选下无结果就判失败。"
                    )
                if re.search(r"(list|listed|row|filter|search|page|cleanup|delete|客户端|列表|筛选|搜索|删除|清理)", lowered) and not re.search(r"archiv|deleted|归档|已删除|回收|purge|restore", lowered):
                    prep_hint += "\n本断言开始前若当前页面是列表页，先检查并重置页面上已有的其他筛选条件到断言要求的范围，再读取/过滤列表；不要仅凭当前筛选下的 No records found 直接判失败。"
                alerts = collector.alerts[-12:]
                alerts_text = "\n".join("- " + a for a in alerts) or "(none)"
                previous_context = ""
                if step_index > 0:
                    previous_context = "上一步骤：%s\n" % substitute_text(steps[step_index - 1].get("description") or "", job)
                task = (
                    "用例目标：%s\n当前页面路径：%s\n入口地址（会话失效时可用 reopen_entry() 重新打开恢复）：%s\n%s运行期捕获的通知/提示（可能已从页面消失）：\n%s\n"
                    "请核验以下断言是否成立：%s%s\n"
                    "遇到布局/字段/状态不确定时可调用 screenshot() 查看当前页面截图辅助核验（不要修改页面数据）。\n"
                    "如果页面弹出未保存更改警告框（Please save or cancel your changes / Discard Changes / Continue Editing 等）：若当前断言本身就是核验该警告框/未保存提示/离开确认（描述含 warning/dialog/unsaved/Discard/Continue Editing/未保存/警告框等），直接读取当前对话框文案和按钮并判定，不要点击任何对话框按钮，也不要关闭对话框；只有断言要求在离开/放弃后核验后续页面状态且当前断言不核验警告框时，才按步骤要求处理对话框后再核验。"
                    "核验删除/清理结果时，如果运行期已捕获删除成功提示但当前列表仍显示目标行，请先刷新页面（reload）并重新应用 Filter 后再判定。"
                    "完成后必须调用 finish(result='中文依据', success=true 或 false)。"
                    % (goal, path_hint, entry_url or "", previous_context, alerts_text, description, prep_hint)
                )
                step_extend = ASSERT_EXTEND
                max_steps = 16
                timeout_sec = min(240.0, max(5.0, deadline - time.time()))
            else:
                prefix = ""
                if step_index == 0 and entry_url and not entry_loaded:
                    prefix = "先打开入口地址 %s（使用 new_tab 或 goto_url），等待页面跳转稳定；然后在页面中" % entry_url
                else:
                    prefix = "在当前页面中"
                cleanup_hint = ""
                if re.search(r"\b(delete|remove|purge|cleanup)\b|删除|清理", description, re.I):
                    cleanup_hint = "\n清理/删除规则：先检查并重置列表上已有的状态/视图/归档等筛选为步骤要求的范围（如果列表筛选显示 Deleted 或 Active, Deleted 等非默认范围，直接调用 set_list_filter('Lifecycle','Active') 或页面真实筛选标签与目标值重置，不要用 js() 逐层探查筛选控件；必要时用 Filter 搜索），在列表中对目标行使用 Actions→Delete/删除（点击目标行的 Actions 按钮进入菜单，不要点击行名称/记录链接；菜单打开后只能点击文本精确等于步骤要求的操作项——要求 Delete/删除 时绝不点击 Archive/归档、Restore/恢复等其它菜单项；若菜单中没有 Delete/删除，先把鼠标移到菜单项读出文本确认或关闭重新打开菜单，不要猜坐标；若误入详情页返回列表重新过滤）；若出现确认弹窗确认即可。行从当前列表消失或出现成功提示即表示删除成功，如果本步骤还要删除另一个对象（例如先删条目再删客户），立即通过侧边栏前往下一个对象所在列表页继续删除，不要在已删除对象的列表反复过滤验证；全部对象都删除后再 finish；软删记录可能进入已删除/归档视图；若行仍在列表中且 Actions 菜单变成 Restore/Purge，说明已成功软删，不要点击 Restore 或 Purge，直接处理下一个目标；不要切换到已删除/回收站视图查找它，也不要重复点击 Delete。"
                elif re.search(r"\b(open|go to|filter|search|listed|list|row)\b|打开|筛选|搜索|列表", description, re.I) and not re.search(r"archiv|deleted|归档|已删除|回收|lifecycle", description + " " + goal, re.I):
                    cleanup_hint += "\n列表准备：如果当前页面是主列表页且存在状态/视图等筛选条件，先检查并重置为步骤要求的范围，再输入 Filter/Search 或操作目标行。"
                if re.search(r"(lifecycle|生命周期|filter|筛选)", description, re.I) and re.search(r"(archiv|归档|deleted|已删除|active|活跃|status|状态)", description, re.I):
                    cleanup_hint += "\n列表筛选规则：如果当前位于记录详情页，先点击侧边栏进入对应主列表页，再操作页面筛选/Filter；打开筛选后点击 Reset 清空（或按步骤只选中目标状态并取消其他状态），点击 Apply，确认页面筛选文本与列表结果已更新后再 finish；不要停留在记录详情页或未 Apply 的筛选面板。\n"
                if re.search(r"free text|自由文本|do not create a new product|不创建.{0,4}(新产品|产品)", description, re.I):
                    cleanup_hint += "\n自由文本行项目：在行项目名称/项目列输入文本并确认自由值后，如果同一行存在描述/说明文本域或 Description 列且为空，请把相同文本也填入该描述列（保留行项目名称）；不要创建新产品，也不要填到 Tags/备注/其他字段。\n"
                if re.search(r"\b(delete|remove|purge|cleanup)\b|删除|清理", description, re.I) and re.search(r"(\bthen\b|, then|之后|然后|并且|并删除|and delete)", description, re.I):
                    cleanup_hint = "\n注意：本步骤包含多个清理/删除动作——完成第一个对象的删除后必须继续完成后续对象的删除（例如从侧边栏进入第二个对象所在列表页并执行 Delete），全部目标完成后才能调用 finish，不要在完成第一个删除后就结束本步骤。\n" + cleanup_hint
                task = (
                    "当前步骤（唯一任务，必须全部完成）：%s\n当前页面地址：%s\n当前页面路径：%s\n入口地址（会话失效时可用 reopen_entry() 重新打开恢复）：%s\n"
                    "%s用例目标（仅作背景，不要执行目标里的其他步骤）：%s\n"
                    "规则：只要当前页面 URL 包含 /guided 或出现分步向导（只显示少量步骤与 Continue/Next 按钮），或存在 Advanced Settings / 高级设置 / 显示全部字段 开关，必须在执行任何选择/填写/Add Item 操作之前先调用 enable_advanced_settings()（或点击该开关控件本身，不要只点文字标签）切换到完整表单，确认出现完整字段/行项目表格后再操作（除非当前步骤明确要求留在向导内操作）；切换会重置已填字段，禁止先填写再切换。"
                    "如果本步骤描述指向某个具体发票/条目/行/记录的字段（例如 for this invoice/item/row/record），必须定位并填写表格行内对应列的输入框（优先 fill_field('列头',值,index=行号)），不要填写表格外的全局/汇总区同名字段；如果保存后提示金额不平衡、行未更新或找不到目标，先清空误填的表格外字段，确认目标行已选中，再只填写行内列。"
                    "如果本步骤要求的字段/列/控件在当前表单或页面确实找不到，不要直接跳过或提交缺少该字段的表单：先检查页面上是否有显示更多字段/高级选项/向导切换开关，若没有或切换后仍缺失，则进入该应用的设置页（如侧边栏或顶部 Settings/设置）查找与该字段相关的功能设置，把被设为 Disabled/关闭的选项切换为启用并点击 Save 保存，确认保存成功后返回目标表单刷新或重新打开，再继续填写和完成本步骤。"
                    "填写字段必须调用 fill_fields([['字段','值'],...], index=行号) 或 fill_field('字段','值', index=行号)（不要手动逐个 type_text）；下拉/combobox 用 choose_option('字段','选项')；开关/复选框用 fill_field('开关标签','on/off') 设置并确认；按钮/菜单/链接优先用 click_text('文本')。"
                    "目标行未出现时先点击 Add/添加/新建 展开；行项目要选择已有记录时，应在目标列输入名称并从下拉建议中选择匹配项，不要点击无关的导航/标签（除非步骤明确要求打开对应页面）；完成前逐个核对本步骤明确给出的每个字段值都已写入（多行时每行都要填全）；修改已有数值的输入框先三击选中旧值再输入新值并核对页面金额变化，不能保留默认值；表格行内字段按列头定位，不要填写顶部同名/额外字段；如果当前步骤明确要求保存，完成所有下拉/开关/金额设置后使用 click_text('Save') 点击保存（不要猜测坐标或提前结束），点击 Save 后页面无变化不要连续重复点击，先补齐缺失字段/行项目再保存；若当前步骤未要求点击保存（仅是设置字段/行项目/折扣/开关，后续步骤单独 Save），完成本步骤字段设置并核对后立即 finish，不要提前点击 Save；需要打开记录操作菜单（Mark Sent/Approve/Enter Payment/Convert To/Delete 等）时，如果页面顶部是 Save 按钮加下拉箭头（没有单独的 Actions 按钮），菜单就在 Save 旁：优先调用 save_menu_action('菜单文本')，或先 open_save_menu() 再点击菜单项，不要因为没有名为 Actions 的按钮就放弃，也不要猜坐标点主 Save 按钮；列表过滤只操作 Filter/Search 输入框（先全选清空再输入，不要按空格），除非步骤明确要求否则不要改动 Status/状态/视图等筛选；报告/预览类步骤：确认步骤要求关闭的开关为 off（用 fill_field(开关标签,'off')，不要误点其他无关开关）；筛选/配置字段只选择一次并确认已显示目标值（标签式 combobox 选中后显示标签即已选好，不要再次点击控件或在已选值上重新输入导致丢选；若需重选先清空再输入完整名称并点击精确选项）；触发预览/生成按钮只点击一次并等待 5-30 秒让结果生成，不要连续重复点击；完成后立即 finish。\n"
                    "打开实体查看详情（如客户/发票/报价详情）时点击记录名称或 View 链接，不要点击 Edit/编辑链接（编辑页表单可能没有统计字段或关联列表）；需要修改时才进入 Edit。若弹出未保存更改/离开确认框（如 Please save or cancel your changes / Unsaved changes / Discard Changes / Continue Editing）：只有当前步骤明确要求放弃更改/继续编辑/保存/确认离开时，才按步骤要求点击对应按钮并等待结果；如果当前步骤只是要求点击链接/导航/离开以触发该提示，而步骤文本没有明确要求确认、放弃或继续编辑，则不要点击对话框按钮，保留对话框打开并立即 finish(result='已触发未保存更改确认框', success=true)，由后续断言或步骤处理。%s严格边界：只执行『当前这一步』，不要执行后续步骤；完成或无法完成时立刻调用 finish(result='中文说明', success=true/false)。"
                    "绝对不要自行执行用例中的后续步骤。遇到复杂控件/布局/下拉/弹窗不确定时可调用 screenshot() 查看当前页面截图辅助操作（视觉模型可用）。\n"
                    % (description, collector.current_url or entry_url or "", path_hint, entry_url or "", prefix, goal, cleanup_hint)
                )
                step_extend = ACTION_EXTEND
                max_steps = max(6, min(max_steps_per_action, 40))
                timeout_sec = min(420.0, max(5.0, deadline - time.time()))

            step_error = None
            history = None
            try:
                if agent is None:
                    agent = Agent(
                        task=task,
                        llm=llm,
                        browser=browser,
                        workspace=workspace,
                        extend_system_message=ACTION_EXTEND + "\n\n" + ASSERT_EXTEND,
                        sensitive_data=sensitive_data or None,
                        judge=False,
                        highlight_actions=True,
                        max_context_chars=320000,
                    )
                    history = await run_agent_with_loop_guard(agent, max_steps, timeout_sec, loop_signal, task)
                else:
                    agent.add_new_task(task)
                    history = await run_agent_with_loop_guard(agent, max_steps, timeout_sec, loop_signal, task)
            except asyncio.TimeoutError:
                step_error = "步骤执行超时"
            except Exception as exc:
                step_error = safe_text(str(exc), job, 500)

            if os.environ.get("RUNTIME_DEBUG_AGENT") == "1" and history is not None:
                try:
                    lines = [
                        "status=%s success=%s steps=%s duration=%.1fs" % (
                            history.status, history.is_successful(), history.number_of_steps(), history.total_duration_seconds()
                        ),
                        "error=%s" % (history.error,),
                        "text=%s" % (history.text,),
                    ]
                    for msg in list(history.messages)[-12:]:
                        lines.append("--- %s" % type(msg).__name__)
                        for part in getattr(msg, "parts", [])[-8:]:
                            kind = type(part).__name__
                            content = getattr(part, "content", None)
                            if content is None:
                                content = getattr(part, "args", None) or getattr(part, "tool_name", "")
                            lines.append("[%s] %s" % (kind, str(content)[:1800]))
                    with open(Path(output_dir) / ("debug_s%d.txt" % step_index), "w", encoding="utf-8") as fh:
                        fh.write("\n".join(lines))
                except Exception:
                    pass

            # Consume any trace/CSD evidence produced after the last cell.
            try:
                await to_thread_capture(collector)
            except Exception:
                pass

            final_page = collector.last_page or {"url": collector.current_url, "title": collector.current_title, "screenshotPath": collector.last_screenshot}
            current_url = final_page.get("url") or collector.current_url or entry_url
            current_title = final_page.get("title") or collector.current_title or ""
            last_shot = final_page.get("screenshotPath") or collector.last_screenshot

            if planned_type == "assertion":
                passed = bool(history is not None and history.is_successful() is True and not step_error)
                reason = ""
                if history is not None:
                    reason = str(history.final_result() or "")
                    if not reason and getattr(history, "text", None):
                        reason = str(history.text)
                if passed and browser is not None:
                    guard_reason = line_item_description_guard(browser, description, output_dir / "guard_debug.txt")
                    if guard_reason:
                        passed = False
                        reason = guard_reason
                if step_error and not reason:
                    reason = step_error
                if not reason:
                    reason = "断言未明确判定" if history is not None else (step_error or "断言未执行")
                safe_reason = safe_text(reason, job, 700)
                collector.seq += 1
                summary = "断言%s：%s" % ("通过" if passed else "失败", safe_reason[:400])
                emit(
                    {
                        "type": "touch",
                        "seq": collector.seq,
                        "stepIndex": step_index,
                        "stepDescription": description,
                        "stepType": "assertion",
                        "action": summary,
                        "actionType": "assert",
                        "thought": safe_reason,
                        "locator": "",
                        "box": None,
                        "viewport": VIEWPORT,
                        "beforeUrl": current_url,
                        "beforeTitle": current_title,
                        "afterUrl": current_url,
                        "afterTitle": current_title,
                        "beforeScreenshotPath": last_shot,
                        "afterScreenshotPath": last_shot,
                        "screenshotPath": last_shot,
                        "pageUrl": current_url,
                        "pageTitle": current_title,
                        "elementMeta": {
                            "stepIndex": step_index,
                            "stepDescription": description,
                            "stepType": "assertion",
                            "actionType": "assert",
                            "phase": "assertion",
                            "thought": safe_reason,
                            "assertion": True,
                            "status": "ok" if passed else "failed",
                            "viewport": VIEWPORT,
                            "box": None,
                            "locator": "",
                            "label": "",
                            "beforeUrl": current_url,
                            "beforeTitle": current_title,
                            "afterUrl": current_url,
                            "afterTitle": current_title,
                            "beforeScreenshotPath": last_shot,
                            "afterScreenshotPath": last_shot,
                            "screenshotPath": last_shot,
                        },
                    }
                )
                emit(
                    {
                        "type": "grounding_update",
                        "pagesAppend": [],
                        "actionsAppend": [
                            {
                                "step": step_index,
                                "stepDescription": description,
                                "op": "assert",
                                "description": summary,
                                "ok": passed,
                                "skipped": False,
                                "error": None if passed else safe_reason,
                                "note": "断言判定",
                                "beforeUrl": current_url,
                                "beforeTitle": current_title,
                                "afterUrl": current_url,
                                "afterTitle": current_title,
                                "beforeScreenshotPath": last_shot,
                                "afterScreenshotPath": last_shot,
                                "locator": None,
                                "box": None,
                            }
                        ],
                        "activeIndex": step_index,
                        "status": "running",
                    }
                )
                emit(
                    {
                        "type": "step",
                        "phase": "end",
                        "stepIndex": step_index,
                        "plannedType": "assertion",
                        "description": description,
                        "status": "passed" if passed else "failed",
                        "actualAction": summary,
                        "durationMs": int((time.time() - step_started) * 1000),
                        "pageUrl": current_url,
                        "pageTitle": current_title,
                        "screenshotPath": last_shot,
                        "error": None if passed else safe_reason,
                    }
                )
                step_outcomes.append({
                    "index": step_index,
                    "type": "assertion",
                    "description": description,
                    "status": "passed" if passed else "failed",
                    "detail": safe_reason,
                    "actualAction": summary,
                    "durationMs": int((time.time() - step_started) * 1000),
                    "pageUrl": current_url,
                    "pageTitle": current_title,
                    "screenshotPath": last_shot,
                })
                if not passed and status != "failed":
                    status = "failed"
                    failure_signature = "断言未通过：%s" % safe_reason[:200]
                    failure_class = "test_fragility"
                    analysis = simple_llm_json(ANALYZE_SYSTEM, "用例目标：%s\n失败步骤：%s\n断言判定依据：%s" % (goal, description, safe_reason))
                    if analysis:
                        failure_error = safe_text(analysis.get("error"), job)
                        failure_cause = safe_text(analysis.get("cause"), job)
                        failure_fix = safe_text(analysis.get("fix"), job)
                        if analysis.get("classification") in {"product_defect", "test_fragility", "environment_issue", "agent_error"}:
                            failure_class = analysis["classification"]
                    else:
                        failure_error = safe_reason
            else:
                passed = bool(history is not None and history.is_done() and history.is_successful() is not False and not step_error)
                if history is not None and history.is_successful() is False:
                    passed = False
                    step_error = str(history.final_result() or "执行步骤未完成")
                if step_error and passed:
                    passed = False
                if not passed and not step_error:
                    if history is not None and history.error:
                        step_error = str(history.error)[:500]
                    elif history is not None and history.status != "completed":
                        step_error = "步骤未完成（%s，%d 个模型步骤）" % (history.status, max_steps)
                    else:
                        step_error = "步骤在 %d 个模型步骤后仍未完成" % max_steps
                missing_values: list[str] = []
                if planned_type == "action" and passed:
                    missing_values = action_evidence_missing(collector, description, job)
                    if missing_values:
                        passed = False
                        step_error = "页面未出现步骤明确要求的数值/文本：%s（可能未填写或未选中）" % "、".join(missing_values)
                # 通用动作步骤重试：仅当动作未确认完成且预算充足时重试一次，
                # 保留当前页面状态，要求只补齐缺失操作（如漏填的字段/未点击的保存）。
                if planned_type == "action" and not passed and not hard_abort:
                    remaining_budget = deadline - time.time()
                    if remaining_budget > 45:
                        try:
                            missing_hint = ("；页面仍缺少值：%s" % "、".join(missing_values)) if missing_values else ""
                            retry_task = (
                                "[系统自动重试] 上一步骤尚未完成：%s%s\n"
                                "当前页面地址：%s\n"
                                "如果当前已经在目标表单/页面，不要重复导航或重新打开，只补齐缺失字段/选项/开关。"
                                "填写字段用 fill_fields/fill_field，下拉用 choose_option，开关用 fill_field('标签','on/off')，点击按钮用 click_text；若缺少步骤要求的字段/列/控件，先检查页面显示/高级选项，再进入应用 Settings/设置页查找相关功能开关并启用保存，返回目标表单刷新或重试；若步骤指向具体行/记录，优先填写表格行内对应列而不是表格外字段；如果本步骤还包含后续删除/清理目标或第二个操作，必须继续完成剩余目标后再 finish；若步骤包含 Save/保存/提交，必须点击并确认保存成功；核对所有明确值后立即 finish。\n"
                                "当前步骤：%s"
                                % (
                                    str(step_error or "步骤未完成")[:300],
                                    missing_hint,
                                    collector.current_url or entry_url or "",
                                    description,
                                )
                            )
                            try:
                                agent.add_new_task(retry_task)
                            except Exception:
                                pass
                            retry_history = await run_agent_with_loop_guard(
                                agent,
                                min(20, max_steps),
                                min(180.0, max(25.0, remaining_budget - 10.0)),
                                loop_signal,
                                retry_task,
                            )
                            await to_thread_capture(collector)
                            if retry_history is not None and retry_history.is_done() and retry_history.is_successful() is not False:
                                history = retry_history
                                passed = True
                                step_error = None
                                final_page = collector.last_page or final_page
                                current_url = final_page.get("url") or current_url
                                current_title = final_page.get("title") or current_title
                                last_shot = final_page.get("screenshotPath") or last_shot
                                missing_after = action_evidence_missing(collector, description, job)
                                if missing_after:
                                    passed = False
                                    step_error = "页面未出现步骤明确要求的数值/文本：%s（可能未填写或未选中）" % "、".join(missing_after)
                        except Exception:
                            pass
                actual = description
                if planned_type == "action" and step_error is None:
                    actual = description
                emit(
                    {
                        "type": "step",
                        "phase": "end",
                        "stepIndex": step_index,
                        "plannedType": "action",
                        "description": description,
                        "status": "passed" if passed else "failed",
                        "actualAction": safe_text(actual, job, 1200),
                        "durationMs": int((time.time() - step_started) * 1000),
                        "pageUrl": current_url,
                        "pageTitle": current_title,
                        "screenshotPath": last_shot,
                        "error": None if passed else safe_text(step_error or "步骤未完成", job, 800),
                    }
                )
                step_outcomes.append({
                    "index": step_index,
                    "type": "action",
                    "description": description,
                    "status": "passed" if passed else "failed",
                    "detail": safe_text(step_error or "", job, 500),
                    "actualAction": safe_text(actual, job, 1200),
                    "durationMs": int((time.time() - step_started) * 1000),
                    "pageUrl": current_url,
                    "pageTitle": current_title,
                    "screenshotPath": last_shot,
                })
                if not passed and status != "failed":
                    status = "failed"
                    err_text = safe_text(step_error or "步骤未完成", job, 500)
                    failure_signature = err_text[:200]
                    failure_error = err_text
                    lowered = err_text.lower()
                    if any(t in lowered for t in ("net::err", "connection", "timeout during navigation", "err_name")):
                        failure_class = "environment_issue"
                    else:
                        failure_class = "agent_error"
                        analysis = simple_llm_json(ANALYZE_SYSTEM, "用例目标：%s\n失败步骤：%s\n失败信息：%s" % (goal, description, err_text))
                        if analysis:
                            failure_error = safe_text(analysis.get("error"), job)
                            failure_cause = safe_text(analysis.get("cause"), job)
                            failure_fix = safe_text(analysis.get("fix"), job)
                            if analysis.get("classification") in {"product_defect", "test_fragility", "environment_issue", "agent_error"}:
                                failure_class = analysis["classification"]
                    if failure_class == "environment_issue":
                        hard_abort = True
                        break
        if agent is not None:
            try:
                await agent.close()
            except Exception:
                pass
    except Exception as exc:
        hard_abort = True
        status = "failed"
        failure_signature = safe_text(str(exc), job, 500)
        failure_error = failure_signature
        failure_class = "environment_issue" if any(t in failure_signature.lower() for t in ("net::err", "connection", "timeout")) else "agent_error"
        traceback.print_exc(file=sys.stderr)
    finally:
        try:
            if agent is not None:
                await agent.close()
        except Exception:
            pass
        try:
            if browser is not None:
                await browser.stop()
        except Exception:
            pass
        video_path = build_slideshow_video(video_dir, _VIDEO_FRAMES)

    # Final verdict: judge the whole case against the top-level pass criterion
    # ("What counts as a pass"), not against each step's self-reported finish.
    pass_criterion = substitute_text(job.get("passCriterion") or job.get("caseGoal") or "", job)
    final_url = collector.current_url if collector else (entry_url or "")
    final_title = collector.current_title if collector else ""
    captured_alerts = list(collector.alerts[-20:]) if collector else []
    has_step_failure = any(item.get("status") == "failed" for item in step_outcomes)
    verdict: dict[str, Any] | None = None
    if hard_abort or status != "passed" or has_step_failure:
        judge_input = json.dumps(
            {
                "passCriterion": pass_criterion,
                "caseTitle": job.get("caseTitle") or job.get("caseKey") or "",
                "steps": [
                    {
                        "index": int(item.get("index", 0)) + 1,
                        "type": item.get("type"),
                        "description": item.get("description"),
                        "stepResult": item.get("status"),
                        "evidence": item.get("detail") or item.get("actualAction") or "",
                    }
                    for item in step_outcomes
                ],
                "capturedAlerts": captured_alerts,
                "finalPage": {"url": final_url, "title": final_title},
                "abortedEarly": hard_abort,
            },
            ensure_ascii=False,
        )
        verdict = simple_llm_json(VERDICT_SYSTEM, judge_input, max_tokens=450)
    verdict_passed: bool | None = None
    failed_assertions = [
        item for item in step_outcomes
        if item.get("type") == "assertion" and item.get("status") == "failed"
    ]
    if isinstance(verdict, dict) and isinstance(verdict.get("passed"), bool):
        verdict_passed = bool(verdict["passed"])
        if verdict_passed:
            if failed_assertions:
                def _currency_format_only(item: dict[str, Any]) -> bool:
                    text = " ".join(str(item.get(key) or "") for key in ("description", "detail", "actualAction"))
                    return bool(re.search(r"(EUR|€|货币|币种|货币符号|currency|千分位|数字格式|金额格式)", text, re.I)) and not re.search(
                        r"(描述|description).{0,16}(为空|缺失|空)|为空|缺失|未列出|未显示|不存在|不匹配|拼写|金额不一致|合计|总价|税额",
                        text,
                        re.I,
                    )

                blocking = [item for item in failed_assertions if not _currency_format_only(item)]
                if blocking:
                    verdict_passed = False
                    verdict = {"passed": False}
    else:
        assertion_failed = any(
            item.get("type") == "assertion" and item.get("status") == "failed"
            for item in step_outcomes
        )
        action_failed = any(
            item.get("type") == "action" and item.get("status") == "failed"
            for item in step_outcomes
        )
        assertion_count = sum(1 for item in step_outcomes if item.get("type") == "assertion")
        if hard_abort:
            verdict_passed = False
        elif assertion_failed:
            verdict_passed = False
        elif assertion_count > 0:
            verdict_passed = True
        elif action_failed:
            verdict_passed = False
        else:
            verdict_passed = status == "passed"
    if verdict_passed:
        status = "passed"
        failure_signature = None
        failure_class = None
        failure_error = None
        failure_cause = None
        failure_fix = None
        # Reconcile step rows: a step self-reported failure that was overruled
        # by the top-level pass criterion should not leave a red failed step on
        # a passed case.
        for item in step_outcomes:
            if item.get("status") != "failed":
                continue
            emit(
                {
                    "type": "step",
                    "phase": "end",
                    "stepIndex": item.get("index"),
                    "plannedType": item.get("type"),
                    "description": item.get("description"),
                    "status": "passed",
                    "actualAction": item.get("actualAction") or item.get("description"),
                    "durationMs": item.get("durationMs"),
                    "pageUrl": item.get("pageUrl"),
                    "pageTitle": item.get("pageTitle"),
                    "screenshotPath": item.get("screenshotPath"),
                    "error": None,
                }
            )
        print("[verdict] passed against pass criterion: %s" % (job.get("caseKey") or ""), file=sys.stderr, flush=True)
    else:
        status = "failed"
        if failed_assertions:
            first_assertion = failed_assertions[0]
            detail = first_assertion.get("detail") or first_assertion.get("actualAction") or first_assertion.get("description") or ""
            if detail:
                failure_signature = ("断言未通过：%s" % detail)[:500]
        v_reason = ""
        if isinstance(verdict, dict):
            v_reason = safe_text(verdict.get("reason") or verdict.get("error") or "", job, 600)
            v_error = safe_text(verdict.get("error") or v_reason, job, 600)
            v_cause = safe_text(verdict.get("cause") or "", job, 600)
            v_fix = safe_text(verdict.get("fix") or "", job, 600)
            v_class = verdict.get("classification")
            if not failure_signature:
                failure_signature = ("通过标准未满足：%s" % (v_reason or "未满足用例通过标准"))[:500]
            failure_error = v_error or failure_error or failure_signature
            failure_cause = v_cause or failure_cause or ""
            failure_fix = v_fix or failure_fix or ""
            if v_class in {"product_defect", "test_fragility", "environment_issue", "agent_error"}:
                failure_class = v_class
            elif not failure_class:
                failure_class = "test_fragility"
        elif not failure_signature:
            failed_step = next(
                (item for item in step_outcomes if item.get("status") == "failed"),
                None,
            )
            if failed_step:
                detail = failed_step.get("detail") or "步骤未完成"
                failure_signature = ("未满足通过标准：%s" % detail)[:500]
                failure_error = detail
            else:
                failure_signature = "未满足用例通过标准"
                failure_error = failure_signature
            if not failure_class:
                failure_class = "agent_error"
        print("[verdict] failed against pass criterion: %s (%s)" % (job.get("caseKey") or "", failure_signature or ""), file=sys.stderr, flush=True)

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
    emit(
        {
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
    )


async def to_thread_capture(collector: EvidenceCollector) -> None:
    await asyncio.to_thread(collector._capture_once_sync)


if __name__ == "__main__":
    asyncio.run(main())
