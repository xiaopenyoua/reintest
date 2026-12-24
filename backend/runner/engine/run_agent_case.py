"""Reintest runtime browser agent powered by browser-use 1.0 (Agent framework).

Each natural-language step is executed by a Browser Use Agent running Python
cells against raw CDP in a persistent REPL. Evidence (page screenshots, DOM
element inventories, UI actions) is captured through a Browser Use workspace
agent_helpers tracer plus an after-cell CDP hook and emitted as the existing
runner NDJSON protocol (grounding, touches, steps, finish).
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import time
import traceback
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

# Keep NDJSON on the original stdout; redirect library/human output to stderr.
_EVENT_FD = os.dup(1)
os.dup2(2, 1)
_event_stream = os.fdopen(_EVENT_FD, "w", encoding="utf-8", buffering=1)
sys.stdout = sys.stderr
os.environ.setdefault("ANONYMIZED_TELEMETRY", "false")

from browser_use import Agent, Browser, Tools  # noqa: E402
from browser_use.domains import DomainRules  # noqa: E402
from browser_use.llm import ChatOpenAI  # noqa: E402

try:
    from PIL import Image  # noqa: E402
except Exception:  # pragma: no cover
    Image = None

for _logger_name in ("browser_use", "bubus", "browser_harness", "httpx2", "pydantic_ai"):
    logging.getLogger(_logger_name).setLevel(logging.ERROR)

LLM_BASE = os.environ.get("LLM_BASE_URL", "").rstrip("/")
LLM_KEY = os.environ.get("LLM_API_KEY", "")
LLM_MODEL = os.environ.get("RUNTIME_AGENT_MODEL") or os.environ.get("LLM_MODEL", "")
REASONING = os.environ.get("RUNTIME_AGENT_REASONING_EFFORT", "none").strip()
VIEWPORT = {"width": 1920, "height": 1080}
_VIDEO_FRAMES: list[str] = []


def emit(payload: dict[str, Any]) -> None:
    try:
        _event_stream.write(json.dumps(payload, ensure_ascii=False) + "\n")
        _event_stream.flush()
    except Exception:
        pass


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z"


def safe_text(value: Any, job: dict[str, Any], limit: int = 1500) -> str:
    text = str(value or "")
    for secret in (job.get("credentials") or {}).values():
        if secret:
            text = text.replace(str(secret), "***")
    for hidden in job.get("redactValues") or []:
        if hidden:
            text = text.replace(str(hidden), "***")
    return text[:limit]


def substitute_text(text: str, job: dict[str, Any]) -> str:
    value = str(text or "")
    timestamp = os.environ.get("TEST_TIMESTAMP") or time.strftime("%Y%m%d%H%M%S")
    value = value.replace("<timestamp>", timestamp)
    for key, item in (job.get("variables") or {}).items():
        token = "${" + str(key) + "}"
        if token in value:
            value = value.replace(token, str(item))
    return value


def save_b64_image(data: str | None, path: Path) -> str | None:
    if not data:
        return None
    try:
        raw = base64.b64decode(data.split(",", 1)[-1] if data.startswith("data:") else data)
        if Image is not None:
            image = Image.open(io.BytesIO(raw)).convert("RGB")
            target = path.with_suffix(".jpg")
            image.save(target, "JPEG", quality=72)
            return str(target)
        target = path.with_suffix(".jpg")
        target.write_bytes(raw)
        return str(target)
    except Exception:
        return None


def build_slideshow_video(video_dir: Path, frames: list[str]) -> str | None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return None
    unique: list[str] = []
    for frame in frames:
        if frame and Path(frame).is_file() and (not unique or unique[-1] != frame):
            unique.append(frame)
    if not unique:
        return None
    try:
        list_path = video_dir / "frames.txt"
        per_frame = 1.2 if len(unique) <= 24 else max(0.5, 24.0 / len(unique))
        lines: list[str] = []
        for frame in unique:
            lines.append("file '%s'" % frame.replace("'", "'\\''"))
            lines.append("duration %.2f" % per_frame)
        lines.append("file '%s'" % unique[-1].replace("'", "'\\''"))
        list_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        out_path = video_dir / "recording.webm"
        proc = subprocess.run(
            [
                ffmpeg, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(list_path),
                "-vf", "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p",
                "-c:v", "libvpx", "-b:v", "600k", "-r", "6", str(out_path),
            ],
            capture_output=True,
            timeout=120,
        )
        if proc.returncode == 0 and out_path.is_file() and out_path.stat().st_size > 0:
            return str(out_path)
    except Exception:
        pass
    return None


def simple_llm_json(system: str, prompt: str, max_tokens: int = 600) -> dict[str, Any] | None:
    if not LLM_BASE or not LLM_MODEL:
        return None
    payload: dict[str, Any] = {
        "model": LLM_MODEL,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0,
        "max_tokens": max_tokens,
    }
    if REASONING and REASONING != "default":
        payload["reasoning_effort"] = REASONING
    try:
        request = urllib.request.Request(
            LLM_BASE + "/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "Authorization": "Bearer " + LLM_KEY},
        )
        with urllib.request.urlopen(request, timeout=20) as response:
            data = json.load(response)
        content = data["choices"][0]["message"].get("content") or ""
        match = re.search(r"\{.*\}", content, re.S)
        if match:
            return json.loads(match.group(0))
    except Exception:
        return None
    return None


def quoted_values(text: str) -> list[str]:
    values: list[str] = []
    for pattern in (r'["“]([^"”]{2,160})["”]', r"(?<![A-Za-z0-9_])'([^']{2,160})'(?![A-Za-z0-9_])"):
        for match in re.finditer(pattern, str(text or "")):
            value = match.group(1).strip()
            if value and value not in values and not re.fullmatch(r"[\d\s.,:$€¥%/-]+", value):
                values.append(value)
    return values


ANALYZE_SYSTEM = """你分析一次运行时浏览器测试失败。只返回 JSON：
{"error":"发生了什么", "cause":"根因分析", "fix":"给修复者的具体建议", "classification":"product_defect|test_fragility|environment_issue|agent_error|unknown"}。
用简体中文，每项不超过 400 字。"""

VERDICT_SYSTEM = """你是端到端 Web 测试的最终判定器。判定规则：
整条用例是否通过，只依据用例顶部的“通过标准（What counts as a pass）”（passCriterion），而不是逐个步骤的执行自述。
输入包含：passCriterion、用例标题、按顺序执行的步骤（Action / Assertion）及其步骤结果/证据说明、运行期捕获的通知/提示、最终页面 URL/标题、是否异常中止。
判定要求：
1. 只有 passCriterion 中的全部要求（包括金额、状态、持久化、列表可见性、清理结果等）都被实际证据证明满足，才可 passed=true。
2. Action 步骤的 success=false/步骤未完成仅表示该动作步骤自述未确认，不自动等于整条用例失败；如果后续页面状态、捕获通知、后续操作或 Assertion 结果证明该动作效果和通过标准已达成，必须 passed=true。
3. Assertion 步骤的具体不满足是重要证据；如果它表明 passCriterion 的某项要求没有满足，应 passed=false（例如要求默认数量 2/总额 $50，但实际数量 1/总额 $25）。
4. 环境阻塞、未执行完必要验证、清理未完成或无法证明通过标准满足时，passed=false。
只返回 JSON：
{"passed":true|false,"reason":"中文判定依据","error":"失败时发生了什么","cause":"失败根因","fix":"给修复者的具体建议","classification":"product_defect|test_fragility|environment_issue|agent_error|unknown"}
每项不超过 300 字。"""

ACTION_EXTEND = """你正在执行一条端到端 Web 测试步骤。只完成当前这一步，完成或无法完成时都必须调用 finish(result='中文说明', success=true/false) 交付。
规则：
1. 只操作当前页面上真实可见的元素，不要执行后续步骤，不要编造不存在的按钮/路由。
1.1 禁止无效循环：如果连续两次只读查询（页面文本/元素列表/DOM）得到相同结果，说明页面已稳定，必须立即基于当前结果执行真实交互或调用 finish 交付，禁止再次重复相同的只读查询或相同分析。
1.2 完成即交付：一旦页面出现步骤要求的成功提示、目标详情页或目标数据（例如保存成功跳转详情、筛选结果已显示目标行），立即调用 finish(result=中文说明, success=true)，不要在本步骤末尾额外返回列表/筛选/刷新/切换筛选去二次验证，除非当前步骤明确要求这些操作。
2. 优先使用页面辅助树或 js() 只读获取真实元素坐标，然后用 click_at_xy / type_text / fill_input / press_key / scroll 执行真实交互；不要用 js() 直接改 DOM 或执行 element.click()/派发点击事件，以便记录动作证据。
3. 可搜索下拉/autocomplete：如果目标选项未出现，先在该字段输入搜索词并等待选项加载，再点击精确匹配的选项，不要点错不相关选项。
3.1 在可搜索下拉/自动完成字段输入后，如果出现选项列表，必须点击与目标文本精确匹配的选项，并确认选中后页面自动填充的字段/价格/描述已经写入；绝不能在选项弹出但未选择时结束步骤或点击保存。
3.2 新增行/子表单（点击 Add Item/添加 等按钮后）：在新出现的行内根据列标题/相邻标签定位各输入框并逐一填写，每次填写后读取 input.value 并检查行合计是否更新；若输入框未获得可见标签，使用表格列头或所在列位置判断字段；确认行数据已写入后再完成当前步骤。
4. 列表清理/删除/恢复：使用页面 Filter/Search 过滤到目标记录行，点击该行的 Actions 菜单执行对应操作并确认弹窗；不要操作其他行。
5. 表单字段按标签/列名严格匹配，填写后确认值正确；点击后若出现确认弹窗需确认。页面正在加载（spinner/空容器）时先等待内容出现，不要反复刷新或猜测 URL。
5.1 列表 Filter/Search 输入框通常输入即生效：如果已有内容先清空（全选删除/Backspace）再输入目标文本，等待少量时间看过滤结果；不要反复按 Enter、重复填写相同内容或反复点击 Clear，输入框已显示目标内容且列表过滤后可继续下一步。
5.2 分步向导/多步骤表单：按页面按钮（Continue/Next/Back/Review and Send 等）逐步完成；按钮在屏幕外时先滚动到可见再点击；按钮 disabled 时检查当前步骤的必填字段是否已填；在最终审核/保存页点击 Save Draft/Save/Save and Send 等保存按钮，出现成功提示或跳转到详情/列表后完成步骤。
5.3 复杂表单页面如果有 Advanced Settings / 高级设置 / 全部字段 开关，或当前是分步向导但缺少当前步骤需要的字段（如行项目、税率、折扣、备注），优先在开始填写前先打开开关切换到完整表单再填写，避免在向导中反复 Back/Continue；已经填好关键数据后不要随意切换设置开关/向导模式，以免表单重置；如果确实切换后数据丢失，必须重新补齐所有关键字段再继续。
5.4 步骤要求刷新页面时直接执行 cdp('Page.reload') 或 js('location.reload()') 并等待页面重新加载完成；不要重新导航到猜测 URL。
5.5 表单中的下拉选择需打开选项并点击精确文本，开关/复选框按步骤要求切换并确认状态（aria-checked/checked/视觉状态）符合预期；保存前核对所有必需字段/金额已正确显示。
5.6 打开新页面或点击跳转后，如果页面元素为空或仍在加载，先调用一次 wait_for_load()/wait_for_element(...) 或等待 1-2 秒后再读取 DOM；wait_for_load 最多调用一次，即使返回超时，只要页面已出现可见表单/按钮等真实元素就立即继续操作，禁止反复调用 wait_for_load 或反复刷新；如果连续等待后页面仍空白，可刷新一次再操作。
5.7 如果表单输入框缺少可访问 label，不要放弃：结合 placeholder、name/id、aria-label、相邻可见字段文本、表格列头、所在区块或“表单中第一个空白文本输入框”等上下文定位字段并填写；填写后读取 input.value 确认值已写入。
5.8 原生 <select> 下拉不要靠坐标点击选项弹窗：通过 JS 将 select.value 设为匹配 option 的 value 并派发冒泡的 input/change 事件，然后读取 select 的显示文本确认；自定义下拉则点击控件后读取 option 文本并点击精确匹配项。开关/复选框点击后读取 aria-checked/checked 确认状态已按步骤要求改变，未变化时可点击其可见 label 或相邻文本再确认。
5.9 严格只填写步骤提到的字段，未提到的字段保持为空：字段必须按名称严格匹配，不要把值填进相邻字段；例如步骤只要求填写行项目 Item/名称时，只填写 Item 并继续后续字段，不要改成或额外填写 Description/描述/备注文本域（只有步骤明确提到 Description/描述/备注时才填写）。
5.10 行项目 Item/名称输入框通常接受自由文本：输入后先等待并查看下拉选项，如果有精确匹配项必须点击该选项；如果等待后确实没有匹配项且字段允许自由文本，可保留已输入文本（必要时按 Enter/Tab 确认自由值）并继续填写数量/单价/保存，不要为了生成下拉选项而进入 New Product 等新增产品/实体弹窗（除非步骤明确要求创建该实体）。
5.11 行项目填写 Item、Unit Cost、Quantity 后，确认 Line Total/Subtotal/Total 已按预期更新；如果金额仍为 0，点击输入框外空白或按 Tab 触发失焦计算，或重新打开 Item 下拉选择精确匹配项，确认行合计更新后再继续保存；不要反复读取同一页面状态。
5.13 付款/收款表单同时存在“额外/总收款金额（Amount received / Overpayment）”字段与发票行内“已收（Received）”输入框时，如果步骤要求把某张具体发票的已收金额设为指定数值，应填写该发票行内的 Received/已收输入框并保持行勾选，不要填写上方的额外金额字段；填写后确认该行金额与 Total 已更新。
5.14 表单所有要求的字段、下拉、开关都设置完成后，立即点击 Save/提交按钮；不要为了确认而反复读取 DOM、开关的父元素或页面文本。若一次读取已经显示字段值、选中项和开关状态符合步骤要求，下一步直接点击保存并等待成功提示/页面跳转后 finish(success=true)。
5.12 自定义下拉（react-select / headlessui combobox 等）选择选项：优先直接调用通用辅助函数 choose_option('字段标签', '选项文本')（它内部用真实鼠标点击控件、点击匹配 option 或输入过滤后回车，并记录动作证据），无需先反复读取 HTML。若手动操作：先确保控件在视口内；点击控件打开选项列表后读取 option 真实位置并点击与目标文本精确匹配的选项；选项在视口下方时在已聚焦输入框 type_text(目标文本) 过滤后按 Enter。选择后必须读取控件显示文本确认已生效，再继续下一个字段/保存；不要只读取 DOM 后跳过操作或直接保存。若下拉选项较多、目标选项在视口下方（y 超出 1080）或无法看到，可在已聚焦的 combobox 输入框 type_text(选项文本) 过滤后按 Enter，或先滚动页面/选项列表再点击选项。若多次尝试仍无法展开/选择自定义下拉，可直接调用通用辅助函数 choose_option('字段标签', '选项文本')（内部用真实鼠标点击并记录证据，必要时自动输入过滤并回车），然后读取页面确认选中值。
5.15 页面上存在多个下拉/combobox（例如 Vendor 与 Client、Customer 与 Vendor 等）时，先根据字段标签/placeholder/相邻文字确认当前控件就是步骤要求的字段。如果输入目标文本后出现 "No records found"/无匹配选项，说明选错了字段：最多尝试一次，随后立即关闭该下拉（Escape 或点击空白）并尝试下一个标签匹配的控件，禁止在同一个错误控件上反复点击、输入、再点击超过 2 次；严禁把 Client/Customer 名称填进 Vendor 等不相关字段。
6. 多选筛选（如 Lifecycle：Active/Archived）如果步骤要求只看某个状态，必须先 Reset 或取消其他状态，只保留目标状态后点击 Apply，确认筛选文本只显示目标状态。
6.1 请尽量在同一个 Python cell 中批量完成“读取页面→执行动作→确认结果”，减少仅做页面探查的单独轮次；不要用多个 cell 重复打印同一页面文本/元素列表；每次读取后直接执行下一步动作。但要保证每次真实动作发生在正确页面状态上。
6.2 如果步骤要求操作主列表的筛选/搜索/菜单，而当前位于某条记录的详情或编辑页（URL 形如 /clients/<id>、/invoices/<id>/edit 等），请先点击侧边栏进入对应主列表页，再操作主列表上的筛选控件；不要误用详情页内嵌子列表的筛选器。
7. 如果页面出现暂时性网络/服务器错误提示（例如 Server not reachable / An error occurred / 网络错误 / 连接失败），或者打开页面后只剩标题、正文为空/仅空白（SPA 尚未渲染或服务临时异常），等待 3-5 秒后刷新或重新打开当前/入口地址，最多重试 3 次，直到页面出现真实内容后继续该步骤；不要在一次等待后就判定失败。
8. 如果步骤要求某个动作完成，必须在真实页面执行并确认结果出现后再 finish(success=true)。无法完成时 finish(success=false, text=原因)，不要伪造成功。
8.1 动作步骤只判断当前动作是否完成并达到预期页面状态；不要因为成功提示文案拼写、金额/断言不一致等属于后续断言的问题而把动作步骤标为失败（这些由断言步骤判定）；动作已成功完成时返回 success=true，除非操作本身无法执行。
8.2 如果入口 URL 显示登录/跳转中间页但当前步骤并未要求登录（例如演示环境自动登录尚未完成），不要猜测或输入任意账号密码；等待 3-5 秒或重新打开入口 URL（最多 3 次），等待页面自动进入应用后再继续。
9. 清理/删除步骤：对每个目标记录执行一次 Actions → Delete → 确认弹窗；看到成功提示或目标从当前 Active 列表消失即视为已删除，不要为了确认而进入 Deleted/Purge、恢复记录或反复切换 Lifecycle 筛选；如果目标已不在 Active 列表中，直接视为已删除并处理下一个目标；所有目标的删除都完成后立即 finish(success=true)，不要执行步骤未要求的额外清理或验证。"""

ASSERT_EXTEND = """你正在核验一条端到端 Web 测试断言。先只读检查当前真实页面；如果断言依赖的操作结果（如 Restore / Delete / Approve / Convert / Mark Paid / 切换列表 Lifecycle 筛选）尚未执行且页面存在可见入口，请先完成最少的必要操作（打开正确记录行 Actions 菜单并执行对应操作、确认弹窗、必要时用 Filter/Search 过滤或切换筛选），再判定。
必须调用 finish(result='中文依据', success=true/false) 交付：success=true 表示断言成立，false 表示不成立。
严格基于页面实际可见内容：
- 引号中的文案/金额/拼写必须逐字核对，页面拼写错误判 false；
- 断言要求 line item "X" 时，必须确认 X 出现在行项目 Description/描述字段或详情描述列中；仅 Item/产品字段显示 X 而 Description 为空判 false；
- 列表/状态断言必须核对当前筛选/生命周期/状态是否与断言一致；成功提示类断言必须先核对运行期捕获的通知/提示（即使 toast 已从页面消失），只要捕获文本包含成功语义与目标操作/对象（如 "Successfully restored client"），且对应操作已执行或记录已进入预期状态，就判 true；不要因为提示已消失或页面筛选已变化而否认已捕获的成功提示，也不要为了找提示反复切换筛选超过必要次数；
- 核对列表/记录是否列出时若当前在详情页，先点击侧边栏进入对应主列表页（必要时切换筛选为断言要求的列表状态）再判定；
- 如果页面显示暂时性服务器/网络错误提示（Server not reachable / An error occurred / 连接失败），先等待几秒/刷新或重试读取，再判定；
- 不要修改无关数据，不要伪造提示，无把握时不要判 true。"""


# JavaScript injected into the REPL worker to trace UI helper actions.
AGENT_HELPERS_TEMPLATE = r'''
import json, os, time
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
_JS_READS = [0]
_JS_READ_LIMIT = 6
_ORIG_JS = _H.js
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
        if _JS_READS[0] >= _JS_READ_LIMIT:
            try:
                reads_body_len = int(_ORIG_JS("document.body ? document.body.innerText.trim().length : 0") or 0)
            except Exception:
                reads_body_len = 0
            if reads_body_len > 20:
                try:
                    with open(_TRACE + ".loop", "w", encoding="utf-8") as f:
                        f.write("reads:%d" % _JS_READS[0])
                except Exception:
                    pass
        if n >= 3 and now - first >= 6.0:
            try:
                body_len = int(_ORIG_JS("document.body ? document.body.innerText.trim().length : 0") or 0)
            except Exception:
                body_len = 0
            if body_len > 20:
                try:
                    with open(_TRACE + ".loop", "w", encoding="utf-8") as f:
                        f.write(str(n))
                except Exception:
                    pass
            elif now - _JS_RELOAD["last"] >= 10.0 and _JS_RELOAD["count"] < 2:
                _JS_RELOAD["last"] = now
                _JS_RELOAD["count"] += 1
                try:
                    _H.cdp("Page.reload")
                except Exception:
                    try:
                        _ORIG_JS("location.reload()")
                    except Exception:
                        pass
                _JS_SEEN.clear()
                _JS_READS[0] = 0
                return (str(result) + "\n[平台提醒] 页面正文为空/仍在加载，已自动刷新页面；请等待真实内容出现后再继续操作，不要重复读取空白页面。") if isinstance(result, str) else result
        if n >= 2:
            note = ("\n[平台提醒] 相同的只读 js 查询已重复 %d 次且结果完全不变。禁止再次调用相同的只读查询；"
                    "如果页面仍在加载请等待页面出现真实内容后再操作；否则请立即基于上面已有结果执行真实交互"
                    "（click_at_xy/type_text/fill_input/press_key 等），如果当前步骤目标已达成或无法继续，"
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

# Wrap helpers so each UI action is recorded once and runs in the real REPL.
_orig_click = _H.click_at_xy
def click_at_xy(x, y, button="left", clicks=1):
    _JS_READS[0] = 0
    _SUPPRESS[0] += 1
    try:
        info = _at_point(x, y)
    finally:
        _SUPPRESS[0] -= 1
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
    _SUPPRESS[0] += 1
    try:
        result = _orig_type(text)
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
def press_key(key, modifiers=0):
    _JS_READS[0] = 0
    if _SUPPRESS[0] > 0:
        return _orig_press(key, modifiers)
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
      const labs = [...document.querySelectorAll('label,span,div,p,th,dt')].filter(el => {
        const t = norm(el.innerText || el.textContent);
        return t === norm(label) && el.children.length === 0 && vis(el);
      });
      const controls = [...document.querySelectorAll('select,input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]),[role="combobox"],button')].filter(vis);
      let best = null;
      for (const lab of labs) {
        const lr = lab.getBoundingClientRect();
        for (const c of controls) {
          const r = c.getBoundingClientRect();
          const cy = r.top + r.height / 2, ly = lr.top + lr.height / 2;
          if (Math.abs(cy - ly) > 90) continue;
          if (r.left < lr.left - 200 && r.top < lr.bottom) continue;
          const dist = Math.abs(cy - ly) * 4 + Math.max(0, r.left - lr.right) + Math.max(0, lr.left - r.left);
          if (!best || dist < best.dist) best = {dist, tag: c.tagName.toLowerCase(), x: r.left + r.width / 2, y: r.top + r.height / 2, id: c.id || ''};
        }
        for (const el of document.querySelectorAll('label')) {
          if (el === lab && el.getAttribute('for')) {
            const c = document.getElementById(el.getAttribute('for'));
            if (c && vis(c)) { const r = c.getBoundingClientRect(); best = {dist: -1, tag: c.tagName.toLowerCase(), x: r.left + r.width / 2, y: r.top + r.height / 2, id: c.id || ''}; }
          }
        }
      }
      return JSON.stringify(best);
    })()""" % label_json
    control = _rect_js(find_control_js)
    if not control:
        return "choose_option: 未找到字段 %s 的可见控件" % label_text
    if control.get("tag") == "select" and control.get("id"):
        sel_js = """(() => { const el = document.getElementById(%s); if (!el) return 'missing';
          const opt = [...el.options].find(o => String(o.textContent || '').trim().toLowerCase() === %s || String(o.value || '').toLowerCase() === %s);
          if (!opt) return 'no-option'; el.value = opt.value; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); return String(opt.textContent || '').trim(); })()""" % (_json.dumps(control["id"]), option_json, option_json)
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
    _time.sleep(0.6)
    find_option_js = """(() => {
      const option = %s;
      const norm = (v) => String(v || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
        return r.width > 3 && r.height > 3 && st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.01 &&
          r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
      const nodes = [...document.querySelectorAll('[role="option"],[role="menuitem"],li,div,span')].filter(el => {
        if (!vis(el)) return false; const t = norm(el.innerText || el.textContent);
        if (t !== norm(option)) return false; const r = el.getBoundingClientRect();
        return r.width < 900 && r.height < 120;
      });
      nodes.sort((a,b) => { const ar=a.getBoundingClientRect(), br=b.getBoundingClientRect(); return ar.width*ar.height - br.width*br.height; });
      if (!nodes.length) return '';
      const r = nodes[0].getBoundingClientRect();
      return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2});
    })()""" % option_json
    opt_pos = _rect_js(find_option_js)
    if not opt_pos:
        # Fallback: type into focused combobox and press Enter.
        try:
            type_text(str(option_text))
            _time.sleep(0.4)
            press_key("Enter")
            _time.sleep(0.5)
            return "choose_option: 无可见 option，已尝试输入并回车 %s" % option_text
        except Exception as exc:
            return "choose_option: 未找到选项 %s (%s)" % (option_text, str(exc)[:100])
    try:
        click_at_xy(float(opt_pos["x"]), float(opt_pos["y"]))
        _time.sleep(0.5)
        return "choose_option: 已选择 %s（字段 %s）" % (option_text, label_text)
    except Exception as exc:
        return "choose_option: 点击选项失败 %s" % str(exc)[:120]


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
'''


def write_agent_helpers(workspace: Path, trace_path: Path) -> None:
    target = workspace / ".browser-use" / "agent-workspace" / "agent_helpers.py"
    target.parent.mkdir(parents=True, exist_ok=True)
    content = AGENT_HELPERS_TEMPLATE.replace("__TRACE_PATH__", str(trace_path))
    target.write_text(content, encoding="utf-8")


class _TraceDomains(DomainRules):
    def __bool__(self) -> bool:
        return True

    def blocked(self, url: str) -> str | None:
        return None

    def prompt(self, browser_blocks: bool = True) -> str:
        return ""


class ReintestBrowser(Browser):
    """Browser Use Browser with a custom env trace path and after-cell CDP hook."""

    def __init__(self, *args: Any, trace_path: Path, trace_callback: Any, redact_hashes: list[str] | None = None, **kwargs: Any):
        super().__init__(*args, **kwargs)
        self._trace_path = str(trace_path)
        self._redact_hashes = ",".join(redact_hashes or [])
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
                    "thought": "Browser Use Agent 执行",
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
                        "thought": "Browser Use Agent 执行",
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
                            "note": "Browser Use Agent 动作",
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
    max_steps_per_action = int(os.environ.get("RUNTIME_MAX_ACTIONS_PER_STEP") or 16)
    case_timeout_sec = int(os.environ.get("RUNTIME_CASE_TIMEOUT_SEC") or 360)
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

    emit({"type": "phase", "phase": "browser", "label": "启动 Browser Use Agent", "stepTotal": len(steps), "pageUrl": entry_url or base_url or None})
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
        browser = ReintestBrowser("chromium", headless=True, keep_alive=True, trace_path=trace_path, trace_callback=collector.after_cell, redact_hashes=redact_hashes)
        collector.browser = browser

        llm_kwargs: dict[str, Any] = {
            "model": LLM_MODEL,
            "base_url": LLM_BASE,
            "api_key": LLM_KEY,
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

        agent: Agent | None = None
        cumulative_max_steps = 1  # incremented below; max_steps is per run in 1.0
        step_outcomes: list[dict[str, Any]] = []
        hard_abort = False

        for step_index, step in enumerate(steps):
            if time.time() > deadline:
                status = "failed"
                failure_signature = "用例运行超过运行时预算（%ss）" % case_timeout_sec
                failure_class = "agent_error"
                failure_error = failure_signature
                hard_abort = True
                break
            planned_type = "assertion" if step.get("type") == "assertion" else "action"
            description = substitute_text(step.get("description") or "", job)
            job["_current_step_description"] = description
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

            if planned_type == "assertion":
                names = quoted_values(description) or quoted_values(goal)
                target_name = ("“%s”" % names[0]) if names else "目标记录"
                prep_hint = ""
                lowered = description.lower()
                combined = description + " " + goal
                if re.search(r"restor|恢复", lowered):
                    prep_hint = (
                        "\n如果断言要求出现恢复成功提示但记录尚未恢复：先在列表（必要时用 Filter/Search 过滤）找到%s，打开该行 Actions 菜单点击 Restore/恢复并确认弹窗，等待提示出现后再判定。"
                        % target_name
                    )
                elif re.search(r"(no longer listed|not listed|不再列出|不再显示|已删除)", lowered) and re.search(r"delete|remove|cleanup|清理|删除", combined, re.I):
                    prep_hint = (
                        "\n如果断言要求记录不再列出且用例包含清理删除：先确保处于 Active 列表（如当前筛选不是仅 Active，则打开 Lifecycle 筛选先点击 Reset，只勾选 Active，点击 Apply，确认筛选文本只显示 Active）；"
                        "若%s仍在列表中，先用 Filter/Search 过滤到该记录，打开该记录行 Actions 菜单点击 Delete/删除并确认弹窗；若在 Active 列表中没有该记录则按事实判定。"
                        % target_name
                    )
                elif re.search(r"(listed as an active|active client|active 客户|活跃客户|活跃列表|active list)", lowered):
                    prep_hint = (
                        "\n如果当前列表筛选不是仅 Active：打开 Lifecycle 筛选，先点击 Reset（或取消 Archived 等其他状态），只勾选 Active，点击 Apply，确认筛选文本只显示 Lifecycle: Active 后，再核对目标记录是否在列表中。"
                    )
                alerts = collector.alerts[-12:]
                alerts_text = "\n".join("- " + a for a in alerts) or "(none)"
                previous_context = ""
                if step_index > 0:
                    previous_context = "上一步骤：%s\n" % substitute_text(steps[step_index - 1].get("description") or "", job)
                task = (
                    "用例目标：%s\n当前页面路径：%s\n%s运行期捕获的通知/提示（可能已从页面消失）：\n%s\n"
                    "请核验以下断言是否成立：%s%s\n"
                    "完成后必须调用 finish(result='中文依据', success=true 或 false)。"
                    % (goal, path_hint, previous_context, alerts_text, description, prep_hint)
                )
                step_extend = ASSERT_EXTEND
                max_steps = 6
                timeout_sec = min(40.0, max(15.0, deadline - time.time()))
            else:
                prefix = ""
                if step_index == 0 and entry_url:
                    prefix = "先打开入口地址 %s（使用 new_tab 或 goto_url），等待页面跳转稳定；然后在页面中" % entry_url
                else:
                    prefix = "在当前页面中"
                task = (
                    "用例目标（仅作背景，不要执行目标里的其他步骤）：%s\n当前页面路径：%s\n"
                    "%s只完成当前这一步：%s\n"
                    "严格边界：只执行上面『当前这一步』描述的动作；完成当前步骤（不需要完成整个用例）或无法完成时立刻调用 finish(result='中文说明', success=true/false)。"
                    "绝对不要自行继续执行用例中的后续步骤（例如当前步骤未要求的归档/筛选/删除/保存/转换等）。"
                    % (goal, path_hint, prefix, description)
                )
                step_extend = ACTION_EXTEND
                max_steps = max(6, min(max_steps_per_action, 20))
                timeout_sec = min(90.0, max(15.0, deadline - time.time()))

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
                        use_vision=False,
                        judge=False,
                        highlight_actions=False,
                        max_context_chars=120000,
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
                                "note": "Browser Use Agent 断言判定",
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
                    step_error = str(history.final_result() or "Browser Use Agent 报告步骤未完成")
                if step_error and passed:
                    passed = False
                if not passed and not step_error:
                    if history is not None and history.error:
                        step_error = str(history.error)[:500]
                    elif history is not None and history.status != "completed":
                        step_error = "步骤未完成（%s，%d 个模型步骤）" % (history.status, max_steps)
                    else:
                        step_error = "步骤在 %d 个模型步骤后仍未完成" % max_steps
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
    if isinstance(verdict, dict) and isinstance(verdict.get("passed"), bool):
        verdict_passed = bool(verdict["passed"])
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


LOOP_FINALIZE_PROMPT = (
    "系统检测到上一步执行出现重复只读循环并已中断。只根据当前浏览器真实页面状态判断『当前步骤』是否已经完成："
    "如果目标已达成（例如已经跳转到目标页面或目标结果已出现），立即调用 finish(result='中文说明', success=true)；"
    "如果尚未完成或无法确认，调用 finish(result='未完成原因', success=false)。不要执行任何新的页面动作。"
)
LOOP_RETRY_PROMPT = (
    "系统检测到你在当前步骤中连续进行了过多只读查询并已中断。请继续完成下面的当前步骤，但禁止再次进行只读探查："
    "不要再读取 HTML/元素列表/页面文本；必须立即使用真实交互工具执行剩余操作"
    "（点击 click_at_xy、输入 type_text/fill_input、按键 press_key、滚动 scroll；需要选择自定义下拉时直接调用 choose_option('字段标签','选项文本')），"
    "若所需字段、选项、开关已符合步骤要求，请立即点击 Save/提交按钮（不要再次读取历史或验证已完成的字段），保存成功或页面跳转后立即调用 finish(result='中文说明', success=true)；如果当前步骤已经完成也直接 finish。"
)


async def run_agent_with_loop_guard(agent: Any, max_steps: int, timeout_sec: float, loop_signal: Path, task: str = "") -> Any:
    """Run Browser Use Agent with a deterministic loop breaker. On a repeated
    read-only observation loop, cancel the run and retry the same step with an
    explicit action-only instruction (up to 2 retries), then fall back to a
    delivery-only turn carrying the current task text."""
    step_marker = Path(str(loop_signal).rsplit(".loop", 1)[0] + ".step")
    deadline = time.time() + timeout_sec + 10
    for attempt in range(2):
        try:
            loop_signal.unlink()
        except Exception:
            pass
        try:
            step_marker.write_text("%s-%d" % (time.time(), attempt), encoding="utf-8")
        except Exception:
            pass
        if attempt > 0:
            prompt = LOOP_RETRY_PROMPT
            if task:
                prompt += "\n当前步骤：\n" + task
            agent.add_new_task(prompt)
        remaining = max(8.0, deadline - time.time())
        run_timeout = min(timeout_sec, max(20.0, remaining))
        task_obj = asyncio.create_task(
            agent.run(max_steps=max_steps if attempt == 0 else min(max_steps, 8), timeout=run_timeout)
        )
        looped = False
        while not task_obj.done():
            if loop_signal.exists():
                looped = True
                task_obj.cancel()
                try:
                    await task_obj
                except BaseException:
                    pass
                break
            if time.time() > deadline:
                task_obj.cancel()
                raise asyncio.TimeoutError()
            await asyncio.sleep(0.4)
        if not looped:
            return await task_obj
    try:
        loop_signal.unlink()
    except Exception:
        pass
    try:
        step_marker.write_text("%s-final" % time.time(), encoding="utf-8")
    except Exception:
        pass
    finalize_prompt = LOOP_FINALIZE_PROMPT
    if task:
        finalize_prompt += "\n当前步骤（必须依据它判断，对话历史中其他步骤的完成说明不适用于本步骤）：\n" + task
    agent.add_new_task(finalize_prompt)
    return await asyncio.wait_for(agent.run(max_steps=3, timeout=35), timeout=45)


async def to_thread_capture(collector: EvidenceCollector) -> None:
    await asyncio.to_thread(collector._capture_once_sync)


if __name__ == "__main__":
    asyncio.run(main())
