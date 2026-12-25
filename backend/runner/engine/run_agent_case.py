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

# 主模型（用例判定/分析等辅助调用）
LLM_BASE = os.environ.get("LLM_BASE_URL", "").rstrip("/")
LLM_KEY = os.environ.get("LLM_API_KEY", "")
LLM_MODEL = os.environ.get("LLM_MODEL", "")
# Browser Use Agent 专用模型配置（与主模型相互独立）
BROWSER_USE_BASE = (
    os.environ.get("BROWSER_USE_BASE_URL") or os.environ.get("RUNTIME_AGENT_BASE_URL") or LLM_BASE
).rstrip("/")
BROWSER_USE_KEY = os.environ.get("BROWSER_USE_API_KEY") or LLM_KEY
BROWSER_USE_MODEL = (
    os.environ.get("BROWSER_USE_MODEL")
    or os.environ.get("RUNTIME_AGENT_MODEL")
    or LLM_MODEL
)
REASONING = (
    os.environ.get("BROWSER_USE_REASONING_EFFORT")
    or os.environ.get("RUNTIME_AGENT_REASONING_EFFORT", "none")
).strip()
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
        # 采样最多 48 帧并保持总时长约 24s，避免长用例生成数十秒幻灯片导致编码耗时过长。
        if len(unique) > 48:
            step = max(1, (len(unique) + 47) // 48)
            sampled = unique[::step][:48]
            if sampled[-1] != unique[-1]:
                sampled[-1] = unique[-1]
            unique = sampled
        per_frame = 0.5 if len(unique) > 24 else 1.0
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
                "-vf", "scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2,format=yuv420p",
                "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "500k", "-r", "8", str(out_path),
            ],
            capture_output=True,
            timeout=60,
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
3. Assertion 步骤的具体不满足是重要证据；如果它表明 passCriterion 的某项要求没有满足，应 passed=false（例如要求默认数量 2/总额 $50，但实际数量 1/总额 $25）。除第 3.1 条纯货币符号/格式差异外，只要存在明确的 Assertion 失败（例如断言要求的行项目/字段/记录/金额/状态/清理结果未满足），通常应 passed=false；只有后续页面状态、捕获通知、后续操作或证据明确证明该 Assertion 所检查的要求实际上已满足，才可 passed=true。
3.1 金额与货币：如果目标应用统一使用自己的默认货币（例如页面全局显示 EUR / € / 1,000.00 EUR），而步骤文本或断言沿用了其他货币符号/格式（例如 $ / USD / 千分位和小数格式），只要实际金额数值、计算结果、状态流转、持久化和列表展示与 passCriterion 一致，不因货币符号/代码/数字格式差异判失败；即使某个 Assertion 步骤仅因货币符号/格式差异被判 failed，也不得据此判 passed=false；只有金额数值、计算、状态或操作结果本身不符合 passCriterion 时才判失败。
4. 环境阻塞、未执行完必要验证、清理未完成或无法证明通过标准满足时，passed=false。
4.1 如果清理步骤已经执行并删除了客户/记录（导致最终页面看不到先前创建的数据），不要把“清理后看不到数据”当作先前断言未验证：判定应依据各步骤执行时的证据与运行期成功提示。若所有 Assertion 步骤均 passed、运行期证据支持通过标准且清理步骤已完成，应 passed=true；仅当 Assertion 步骤失败或证据明确表明通过标准未满足时才 passed=false。
4.2 清理验证以用例中明确写出的清理步骤与断言为准（例如步骤只断言某条记录不再列出，且删除操作成功、记录已从当前列表消失），不要额外要求用例步骤中不存在的逐项关联检查；只有用例步骤/通过标准明确要求时才检查这些关联清理结果。
只返回 JSON：
{"passed":true|false,"reason":"中文判定依据","error":"失败时发生了什么","cause":"失败根因","fix":"给修复者的具体建议","classification":"product_defect|test_fragility|environment_issue|agent_error|unknown"}
每项不超过 300 字。"""

ACTION_EXTEND = """你正在执行一条端到端 Web 测试步骤。只完成当前这一步，完成或无法完成时都必须调用 finish(result='中文说明', success=true/false) 交付。
规则：
1. 只操作当前页面上真实可见的元素，不要执行后续步骤，不要编造不存在的按钮/路由。
1.1 禁止无效循环：如果连续两次只读查询（页面文本/元素列表/DOM）得到相同结果，说明页面已稳定，必须立即基于当前结果执行真实交互或调用 finish 交付，禁止再次重复相同的只读查询或相同分析。
1.2 完成即交付：一旦页面出现步骤要求的成功提示、目标详情页或目标数据（例如保存成功跳转详情、筛选结果已显示目标行），立即调用 finish(result=中文说明, success=true)，不要在本步骤末尾额外返回列表/筛选/刷新/切换筛选去二次验证，除非当前步骤明确要求这些操作。
2. 优先使用页面辅助树或 js() 只读获取真实元素坐标，然后用 click_at_xy / type_text / fill_input / press_key / scroll 执行真实交互；不要用 js() 直接改 DOM 或执行 element.click()/派发点击事件，以便记录动作证据。
2.1 输入任何文字前必须先点击目标输入框使其真正获得焦点（或直接调用 fill_field/fill_input）；刚点击 Add/添加、下拉选项、普通按钮之后禁止直接 type_text，否则文字会进入此前聚焦的旧输入框（例如把行项目名称写进上方客户搜索框）。
3. 可搜索下拉/autocomplete：如果目标选项未出现，先在该字段输入搜索词并等待选项加载，再点击精确匹配的选项，不要点错不相关选项。
3.1 在可搜索下拉/自动完成字段输入后，如果出现选项列表，必须点击与目标文本精确匹配的选项，并确认选中后页面自动填充的字段/价格/描述已经写入；绝不能在选项弹出但未选择时结束步骤或点击保存。
3.2 新增行/子表单（点击 Add Item/Add/添加 等按钮后）：等待新行出现并重新定位新行内的元素，不要复用点击前的旧坐标；在新出现的表格数据行内按列标题/相邻标签定位各输入框并逐一填写（优先 fill_field('列头',值,index=行号)），禁止点击表格上方/表单其他区域的搜索框、Tags/标签、备注、全局搜索等输入行项目值，也不要把同一值同时填到多个字段；每次填写后读取 input.value 并检查行合计是否更新；若输入框未获得可见标签，使用表格列头或所在列位置判断字段；如果误填了其他字段，先清空误填字段再填写行内对应列；多行场景下已有一行时只点击一次 Add Item 新增空白行，然后把新值填入新出现的最后一行（可用 fill_field(..., index=最后一行)），不得修改或覆盖已有第一行；填好新行后不要再次点击 Add Item（除非步骤还要求新增更多行），也不要重复把上一行字段改成第二行内容；确认每行数据与合计正确后再完成当前步骤。
4. 列表清理/删除/恢复：使用页面 Filter/Search 过滤到目标记录行，点击该行的 Actions 菜单执行对应操作并确认弹窗；不要操作其他行。行内 Actions 操作时必须点击目标行内的 Actions 按钮（可先对目标行的 Actions 按钮坐标做定位），禁止点击行名称/编号链接进入详情页；如果误点进入详情页，立即点击左侧导航栏返回对应主列表页，重新用 Filter 过滤目标行后再点击该行 Actions 按钮。列表页打开后、输入 Filter/Search 前，先检查页面上是否已有其他筛选条件（状态/视图/归档/日期等）限制结果；如果与步骤要求不一致，先重置为默认或步骤要求的范围并应用（可调用通用辅助函数 set_list_filter('筛选标签','目标选项')，传入页面上真实可见的文本；或手动 Reset 后只选中目标选项再 Apply），确认筛选生效后再过滤目标行。
5. 表单字段按标签/列名严格匹配，填写后确认值正确；点击后若出现确认弹窗需确认。页面正在加载（spinner/空容器）时先等待内容出现，不要反复刷新或猜测 URL。
5.1 列表 Filter/Search 输入框通常输入即生效：如果已有内容先清空（全选删除/Backspace）再输入目标文本，等待少量时间看过滤结果；不要反复按 Enter、重复填写相同内容或反复点击 Clear，输入框已显示目标内容且列表过滤后可继续下一步。
5.2 分步向导/多步骤表单：按页面按钮（Continue/Next/Back/Review and Send 等）逐步完成；按钮在屏幕外时先滚动到可见再点击；按钮 disabled 时检查当前步骤的必填字段是否已填；在最终审核/保存页点击 Save Draft/Save/Save and Send 等保存按钮，出现成功提示或跳转到详情/列表后完成步骤。
5.3 只要当前页面 URL 含 guided 步骤，或出现 Advanced Settings / 高级设置 / 显示全部字段 开关，或页面是分步向导（只显示少量步骤与 Continue/Next 按钮），在执行任何选择/填写/Add Item 操作之前必须先调用 enable_advanced_settings()（或直接点击该开关控件本身，不要只点击文字标签）切换到完整表单，确认出现完整字段/行项目表后再操作（除非当前步骤明确要求留在向导内操作）；向导/开关切换可能重置表单，所以绝不要在向导里先填写再切换，否则已有输入会丢失；若确实已切换后数据丢失，必须重新补齐所有关键字段再继续。
5.4 步骤要求刷新页面时直接执行 cdp('Page.reload') 或 js('location.reload()') 并等待页面重新加载完成；不要重新导航到猜测 URL。如果步骤同时要求“Reload 页面并输入筛选条件”：必须先完成 reload、等待页面加载，再输入筛选值；输入筛选后不要再 reload/刷新，否则筛选会丢失。
5.5 表单中的下拉选择需打开选项并点击精确文本，开关/复选框按步骤要求切换并确认状态（aria-checked/checked/视觉状态）符合预期；保存前核对所有必需字段/金额已正确显示。
5.6 打开新页面或点击跳转后，如果页面元素为空或仍在加载，先调用一次 wait_for_load()/wait_for_element(...) 或等待 1-2 秒后再读取 DOM；wait_for_load 最多调用一次，即使返回超时，只要页面已出现可见表单/按钮等真实元素就立即继续操作，禁止反复调用 wait_for_load 或反复刷新；如果连续等待后页面仍空白，可刷新一次再操作。
5.7 如果表单输入框缺少可访问 label，不要放弃：结合 placeholder、name/id、aria-label、相邻可见字段文本、表格列头、所在区块或“表单中第一个空白文本输入框”等上下文定位字段并填写；填写后读取 input.value 确认值已写入。
5.8 原生 <select> 下拉不要靠坐标点击选项弹窗：通过 JS 将 select.value 设为匹配 option 的 value 并派发冒泡的 input/change 事件，然后读取 select 的显示文本确认；自定义下拉则点击控件后读取 option 文本并点击精确匹配项。开关/复选框点击后读取 aria-checked/checked 确认状态已按步骤要求改变，未变化时可点击其可见 label 或相邻文本再确认。
5.9 严格只填写步骤提到的字段，未提到的字段保持为空：字段必须按名称严格匹配，不要把值填进相邻字段；例如步骤只要求填写行项目 Item/名称时，必须填到 Item 列（表格第一列输入框），只填写 Item 并继续后续字段，绝对不要改成或额外填写 Description/描述/备注文本域（第二列大文本域）；只有步骤明确提到 Description/描述/备注时才填写 Description 列。
5.10 行项目/子表单第一列（名称/项目列）输入框通常接受自由文本：输入后先等待并查看下拉选项，如果有精确匹配项必须点击该选项；如果等待后确实没有匹配项且字段允许自由文本，可保留已输入文本并立即按 Tab/Enter 确认自由值并关闭建议浮层，再填写数量/单价/保存；禁止在建议下拉浮层仍打开时直接点击下一列或输入数值（浮层会拦截点击导致数值写错位置）；不要为了生成下拉选项而进入新建实体弹窗（除非步骤明确要求创建该实体）。
5.10.1 在行项目第一列（通常为 Item/名称列）选择已有产品或服务时：只操作该列输入框，禁止点击或把值输入到其他列/下拉；输入名称后等待建议选项并点击与目标名称精确匹配的条目，确认相邻字段（如描述、单价等）已自动带出；若下拉显示 No records found，先确认自己在目标列且输入的是完整名称，必要时关闭后重新在该列输入。
5.10.2 如果步骤明确要求自由文本输入（例如不选择/不创建已有记录，直接输入文本），且同一行还有配套的描述/说明列且它仍为空，可以把相同文本填入该行的描述/说明列；只有这种明确自由文本场景才填写描述列，选择已有建议项或其他普通步骤不要额外填写描述列；填写后确认各字段与行合计正确。
5.11 行项目填写 Item、Unit Cost、Quantity 后，确认 Line Total/Subtotal/Total 已按预期更新；如果金额仍为 0，点击输入框外空白或按 Tab 触发失焦计算，或重新打开 Item 下拉选择精确匹配项，确认行合计更新后再继续保存；不要反复读取同一页面状态。
5.11.1 修改 Discount / Tax / Rate / Amount 等会触发计算的字段后，必须按 Tab 或点击空白处触发 blur/change，并等待汇总区（Subtotal/Discount/Tax/Total/Balance）重新计算更新后再完成步骤；如果输入框已显示新值但汇总仍未变化，再按 Tab/失焦或重新输入一次确认，仍不更新才判定动作失败。
5.13 当页面同时存在顶部/全局字段与表格行内字段（尤其是同名或含义相近的金额/数量字段）时，如果步骤要求设置表格中某条记录行的字段，必须定位并填写该行对应列的输入框（可用 fill_field(列头, 值, index=行号)），不要填写顶部全局字段；如果误填了顶部字段并出现金额不平衡/无记录等提示，先清空误填字段，重新选择/勾选目标行，再只修改行内目标列；填写后确认该行金额与页面汇总已更新。
5.14 表单所有要求的字段、下拉、开关都设置完成后：如果当前步骤明确要求点击 Save/提交/保存，立即点击 Save 并等待成功提示/页面跳转后 finish(success=true)；如果当前步骤只是设置字段/选择/切换、没有要求点击 Save（后续步骤可能单独执行 Save），核对字段值/选中状态后直接 finish(success=true)，不要提前点击 Save；不要为了确认而反复读取 DOM、开关的父元素或页面文本。
5.14.1 状态/生命周期操作（Approve / Convert To / Archive / Restore / Delete 等菜单项）：点击菜单项后如果出现确认弹窗/对话框，必须点击 Yes / Confirm / 确认 按钮完成确认；操作完成后等待页面更新（必要时刷新页面）并确认成功提示或状态已改变；若点击菜单项后页面无变化，最多重试一次，不要反复重开菜单点击同一项超过 2 次；如果再次打开菜单已找不到该操作项、页面状态已变化或运行期已出现对应成功提示，立即视为操作完成并 finish(success=true)，不要继续重复尝试。
5.12 自定义下拉（react-select / headlessui combobox 等）选择选项：优先直接调用通用辅助函数 choose_option('字段标签', '选项文本')（它内部用真实鼠标点击控件、点击匹配 option 或输入过滤后回车，并记录动作证据），无需先反复读取 HTML。若手动操作：先确保控件在视口内；点击控件打开选项列表后读取 option 真实位置并点击与目标文本精确匹配的选项；选项在视口下方时在已聚焦输入框 type_text(目标文本) 过滤后按 Enter。选择后必须读取控件显示文本确认已生效，再继续下一个字段/保存；不要只读取 DOM 后跳过操作或直接保存。若下拉选项较多、目标选项在视口下方（y 超出 1080）或无法看到，可在已聚焦的 combobox 输入框 type_text(选项文本) 过滤后按 Enter，或先滚动页面/选项列表再点击选项。若多次尝试仍无法展开/选择自定义下拉，可直接调用通用辅助函数 choose_option('字段标签', '选项文本')（内部用真实鼠标点击并记录证据，必要时自动输入过滤并回车），然后读取页面确认选中值。
5.15 页面上存在多个下拉/combobox（例如不同实体或不同类型的字段）时，先根据字段标签/placeholder/相邻文字确认当前控件就是步骤要求的字段。如果输入目标文本后出现 "No records found"/无匹配选项，说明选错了字段：最多尝试一次，随后立即关闭该下拉（Escape 或点击空白）并尝试下一个标签匹配的控件，禁止在同一个错误控件上反复点击、输入、再点击超过 2 次；严禁把目标值填进不相关的其他字段。
5.16 通用高效辅助函数（真实鼠标/键盘操作并记录证据，优先使用以减少反复探查）：click_text('文本', role='') 直接点击页面中可见的匹配文本（链接/按钮/菜单项/选项）；fill_field('字段标签或占位符', '值', index=0) 按 label/placeholder/aria-label/name/相邻文字/表格列头定位输入框并点击输入（同名多行时 index 指定第几个）；fill_fields([['字段1','值1'],['字段2','值2']]) 一次填写多个字段；choose_option('字段标签','选项文本') 选择下拉/combobox 选项。批量完成同一区域的多字段填写或点击时，优先在同一个代码单元调用这些辅助函数，再读取页面确认结果，不要逐个字段重复多轮探查。
5.17 行项目/子表单表格字段必须优先调用 fill_field('字段','值', index=行号) 或 fill_fields 填写；如果 click_at_xy 命中的是 div/tr/span 等非输入元素，或 type_text 报“当前焦点不在输入框”，必须立即改用 fill_field/fill_fields（它会按列头定位输入框并聚焦）而不是重复点同一坐标或把数值写到别处；填写后读取 input.value 确认值已写入。
5.18 如果表单/页面缺少步骤明确要求的字段、列或控件，不要直接跳过或判失败：先检查页面上的开关/筛选/高级选项是否将其隐藏或禁用，必要时进入该应用的设置页面检查相关功能开关并启用、保存，再返回目标表单刷新或重新打开后继续填写；不要修改与步骤无关的其他设置。
5.14.2 已保存成功的编辑页（URL 含 /edit）需要前往其他页面时：直接点击左侧导航栏对应链接离开，不要用 goto/CDP 直接改 URL；如果出现未保存更改/离开确认框（Please save or cancel your changes / Discard Changes / Continue Editing / Leave），点击 Discard Changes/放弃更改/Leave 离开（保存已完成，不要点 Continue Editing）。
6. 多选筛选如果步骤要求只看某个状态，必须先 Reset 或取消其他状态，只保留目标状态后点击 Apply，确认筛选文本只显示目标状态。
6.1 请尽量在同一个 Python cell 中批量完成“读取页面→执行动作→确认结果”，减少仅做页面探查的单独轮次；不要用多个 cell 重复打印同一页面文本/元素列表；每次读取后直接执行下一步动作。但要保证每次真实动作发生在正确页面状态上。
6.2 如果步骤要求操作主列表的筛选/搜索/菜单，而当前位于某条记录的详情或编辑页（URL 带记录 ID 或 /edit 等详情路径），请先点击左侧导航栏进入对应主列表页，再操作主列表上的筛选控件；不要误用详情页内嵌子列表的筛选器。打开主模块页面时，必须点击左侧导航栏该模块的链接，禁止点击记录详情页内的同名标签页（其 href 位于记录详情路径下）；若误点进详情页内的同名标签并看到 No records found，立即改为点击左侧导航栏对应链接重新进入主列表。主列表打开后、输入 Filter/Search 前，先检查页面上已启用的其他筛选条件（状态/视图/归档/日期等），确保它们与步骤要求一致。
7. 如果页面出现暂时性网络/服务器错误提示（例如 Server not reachable / An error occurred / 网络错误 / 连接失败），或者打开页面后只剩标题、正文为空/仅空白（SPA 尚未渲染或服务临时异常），等待 3-5 秒后刷新或重新打开当前/入口地址，最多重试 3 次，直到页面出现真实内容后继续该步骤；不要在一次等待后就判定失败。
8. 如果步骤要求某个动作完成，必须在真实页面执行并确认结果出现后再 finish(success=true)。无法完成时 finish(success=false, text=原因)，不要伪造成功。
8.1 动作步骤只判断当前动作是否完成并达到预期页面状态；不要因为成功提示文案拼写、金额/断言不一致等属于后续断言的问题而把动作步骤标为失败（这些由断言步骤判定）；动作已成功完成时返回 success=true，除非操作本身无法执行。
8.2 如果入口 URL 显示登录/跳转中间页，或执行过程中页面被重定向到登录页/会话失效，但当前步骤并未要求登录（例如自动登录/会话恢复尚未完成），严禁猜测或输入任何账号/密码；只能等待 3-5 秒或调用 reopen_entry()（或重新打开入口地址 entry URL，最多 3 次）等待自动登录恢复会话进入应用，再继续当前步骤；不要在登录页反复 goto/刷新；仍停留登录页时调用 finish(success=false, 原因='自动登录失败/环境需要登录')。
9. 清理/删除步骤：对每个目标记录执行一次 Actions → Delete → 确认弹窗；点击菜单项前确认其文本就是 Delete/删除，不要点击 Archive/归档、Restore/恢复等其它操作项；看到成功提示或目标从当前列表消失即视为已删除，不要为了确认而进入回收站/已删除视图、恢复记录或反复切换视图筛选；如果目标已不在当前列表中，直接视为已删除并处理下一个目标；所有目标的删除都完成后立即 finish(success=true)，不要执行步骤未要求的额外清理或验证。"""

ASSERT_EXTEND = """你正在核验一条端到端 Web 测试断言。先只读检查当前真实页面；如果断言依赖的操作结果（如 Restore / Delete / Approve / Convert / Mark Paid / 切换列表筛选）尚未执行且页面存在可见入口，请先完成最少的必要操作（打开正确记录行 Actions 菜单并执行对应操作、确认弹窗、必要时用 Filter/Search 过滤或切换筛选），再判定。
必须调用 finish(result='中文依据', success=true/false) 交付：success=true 表示断言成立，false 表示不成立。
严格基于页面实际可见内容：
- 引号中的文案/金额/拼写必须逐字核对，页面拼写错误判 false；但金额核验以数值与计算为准：若目标应用统一使用其他货币符号/代码或数字格式（例如页面全局显示 EUR/€、1.000,00 EUR 而断言文本写 $/USD、1,000.00），只要金额数值、计算与状态一致且无其他错误，应判 true，不得仅因货币符号/代码/数字格式差异判 false；
- 断言要求某行项目/明细的名称或描述为 "X" 时，必须确认 X 出现在该行对应的描述/说明字段或详情描述列中；仅名称/项目列显示 X 而描述列为空判 false；
- 列表/状态断言必须核对当前筛选/状态是否与断言一致；如果列表显示 0 条或结果不符，先检查并重置页面上已启用的其他筛选条件（状态/视图/归档/日期等）到断言要求的范围（可调用通用辅助函数 set_list_filter('筛选标签','目标选项')，传入页面上真实可见的文本；或手动重置后选择目标选项并点击 Apply），等待列表刷新后再核对；不要仅凭当前筛选下的空结果直接判失败。成功提示类断言必须先核对运行期捕获的通知/提示（即使 toast 已从页面消失），只要捕获文本包含成功语义与目标操作/对象（如 "Successfully restored client"），且对应操作已执行或记录已进入预期状态，就判 true；不要因为提示已消失或页面筛选已变化而否认已捕获的成功提示，也不要为了找提示反复切换筛选超过必要次数；切换筛选并 Apply 后若列表未立即刷新，先等待 1-2 秒或刷新页面并在 Filter/Search 输入目标名称过滤后再核对目标行；
- 状态断言（例如 Approved / Paid / Archived 等）：如果刚执行过状态操作但当前页面仍显示旧状态，先刷新页面（reload）或重新打开该记录详情页再核对；如果运行期已捕获对应成功提示且刷新后状态一致，判 true；不要仅凭 AJAX 前的旧 DOM 判 false；
- 保存/状态操作后的断言：如果当前就在目标记录的详情/编辑页，优先直接在该页核对 Status/金额/行项目与成功提示，不要无故跳到未过滤的列表页找记录；只有断言明确要求检查列表/搜索结果时才进入对应列表并先应用目标过滤；
- 核对列表/记录是否列出时若当前在详情页，先点击侧边栏进入对应主列表页（必要时切换筛选为断言要求的列表状态）再判定；核验列表断言时不要无故 reload/刷新或把 Filter 改成与上一步不同的值：若当前 Filter 已是断言/上一步要求的过滤值，等待加载后直接核对；若 Filter 为空或值不符，按断言与前一步明确指定的值（如客户名或联系邮箱）填写正确过滤值，不要用另一个字段值替代；
- 如果页面显示暂时性服务器/网络错误提示（Server not reachable / An error occurred / 连接失败），先等待几秒/刷新或重试读取，再判定；如果核验过程中被重定向到登录页/会话失效，等待还原或调用 reopen_entry() 重新打开入口地址恢复会话后再回到断言页面核对，不要凭登录页判 false；
- 不要修改无关数据，不要伪造提示，无把握时不要判 true。"""


# JavaScript injected into the REPL worker to trace UI helper actions.
AGENT_HELPERS_TEMPLATE = r'''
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
        if desc_nav and is_nav_target and not wants_leave_form and re.search(r"\b(create|enter|fill|add item|save|type)\b", desc_nav, re.I) and not re.search(r"\b(delete|remove|cleanup)\b|删除|清理", desc_nav, re.I):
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
                if desc_norm and opt_norm and 2 <= len(opt_norm) <= 60 and opt_norm not in desc_norm and opt_norm not in allowed_filter:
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
            if _role_now in ("combobox", "textbox", "searchbox") and isinstance(text, str) and text.strip():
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
            still_open = _ORIG_JS("(() => !!document.querySelector('[role=\"listbox\"],[role=\"option\"]'))()")
            if str(still_open).strip().lower() in ("true", "1"):
                _orig_press("Escape", 0)
                _time.sleep(0.1)
        except Exception:
            pass
        return "choose_option: 已选择 %s（字段 %s）" % (option_text, label_text)
    except Exception as exc:
        return "choose_option: 点击选项失败 %s" % str(exc)[:120]



# Generic high-level helpers: reduce model observation/action rounds while
# still performing real mouse clicks and keyboard input (and recording trace).
def _relax_js(source, args):
    script = "((" + args + ")=>{" + source + "})(" + ",".join(args.values()) + ")"
    return script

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
    """打开 Save 旁菜单并点击指定菜单项（如 Mark Sent、Enter Payment、Convert To、Delete）。"""
    opened = open_save_menu()
    if "未找到" in opened:
        return opened
    res = click_text(action_text)
    time.sleep(0.3)
    return "%s; %s" % (opened, res)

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
    max_steps_per_action = int(os.environ.get("RUNTIME_MAX_ACTIONS_PER_STEP") or 28)
    case_timeout_sec = int(os.environ.get("RUNTIME_CASE_TIMEOUT_SEC") or 1800)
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
        entry_loaded = False
        if entry_url:
            try:
                await browser.start()
                collector.cdp(
                    "Emulation.setDeviceMetricsOverride",
                    width=1920,
                    height=1080,
                    deviceScaleFactor=1,
                    mobile=False,
                )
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

        agent: Agent | None = None
        cumulative_max_steps = 1  # incremented below; max_steps is per run in 1.0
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
                    "如果页面弹出未保存更改警告框（Please save or cancel your changes / Discard Changes / Continue Editing 等），按当前用例步骤意图处理（需要放弃时点击 Discard Changes/放弃更改；需要继续编辑时点击 Continue Editing/继续编辑），确认对话框已关闭后再核验。"
                    "核验删除/清理结果时，如果运行期已捕获删除成功提示但当前列表仍显示目标行，请先刷新页面（reload）并重新应用 Filter 后再判定。"
                    "完成后必须调用 finish(result='中文依据', success=true 或 false)。"
                    % (goal, path_hint, entry_url or "", previous_context, alerts_text, description, prep_hint)
                )
                step_extend = ASSERT_EXTEND
                max_steps = 12
                timeout_sec = min(150.0, max(5.0, deadline - time.time()))
            else:
                prefix = ""
                if step_index == 0 and entry_url and not entry_loaded:
                    prefix = "先打开入口地址 %s（使用 new_tab 或 goto_url），等待页面跳转稳定；然后在页面中" % entry_url
                else:
                    prefix = "在当前页面中"
                cleanup_hint = ""
                if re.search(r"\b(delete|remove|purge|cleanup)\b|删除|清理", description, re.I):
                    cleanup_hint = "\n清理/删除规则：先检查并重置列表上已有的状态/视图/归档等筛选为步骤要求的范围（必要时用 Filter 搜索），在列表中对目标行使用 Actions→Delete/删除（点击目标行的 Actions 按钮进入菜单，不要点击行名称/记录链接；菜单打开后只能点击文本精确等于步骤要求的操作项——要求 Delete/删除 时绝不点击 Archive/归档、Restore/恢复等其它菜单项；若菜单中没有 Delete/删除，先把鼠标移到菜单项读出文本确认或关闭重新打开菜单，不要猜坐标；若误入详情页返回列表重新过滤）；若出现确认弹窗确认即可。行从当前列表消失或出现成功提示即表示删除成功，如果本步骤还要删除另一个对象（例如先删条目再删客户），立即通过侧边栏前往下一个对象所在列表页继续删除，不要在已删除对象的列表反复过滤验证；全部对象都删除后再 finish；软删记录可能进入已删除/归档视图；若行仍在列表中且 Actions 菜单变成 Restore/Purge，说明已成功软删，不要点击 Restore 或 Purge，直接处理下一个目标；不要切换到已删除/回收站视图查找它，也不要重复点击 Delete。"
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
                    "如果本步骤要求的字段/列/控件在当前表单或页面确实找不到，不要直接跳过或提交缺少该字段的表单：先检查页面上是否有显示更多字段/高级选项开关，或进入该应用的设置页检查相关功能开关是否被禁用，启用并保存后返回表单刷新/重新打开再继续本步骤。"
                    "填写字段必须调用 fill_fields([['字段','值'],...], index=行号) 或 fill_field('字段','值', index=行号)（不要手动逐个 type_text）；下拉/combobox 用 choose_option('字段','选项')；开关/复选框用 fill_field('开关标签','on/off') 设置并确认；按钮/菜单/链接优先用 click_text('文本')。"
                    "目标行未出现时先点击 Add/添加/新建 展开；行项目要选择已有记录时，应在目标列输入名称并从下拉建议中选择匹配项，不要点击无关的导航/标签（除非步骤明确要求打开对应页面）；完成前逐个核对本步骤明确给出的每个字段值都已写入（多行时每行都要填全）；修改已有数值的输入框先三击选中旧值再输入新值并核对页面金额变化，不能保留默认值；表格行内字段按列头定位，不要填写顶部同名/额外字段；如果当前步骤明确要求保存，完成所有下拉/开关/金额设置后使用 click_text('Save') 点击保存（不要猜测坐标或提前结束），点击 Save 后页面无变化不要连续重复点击，先补齐缺失字段/行项目再保存；若当前步骤未要求点击保存（仅是设置字段/行项目/折扣/开关，后续步骤单独 Save），完成本步骤字段设置并核对后立即 finish，不要提前点击 Save；需要打开 Save 旁菜单（Mark Sent/Enter Payment/Convert To/Delete 等）时优先调用 save_menu_action('菜单文本')，或先 open_save_menu() 再 click_text('菜单文本')，不要猜坐标点主 Save 按钮；列表过滤只操作 Filter/Search 输入框（先全选清空再输入，不要按空格），除非步骤明确要求否则不要改动 Status/状态/视图等筛选；报告/预览类步骤：确认步骤要求关闭的开关为 off（用 fill_field(开关标签,'off')，不要误点其他无关开关）；筛选/配置字段只选择一次并确认已显示目标值（标签式 combobox 选中后显示标签即已选好，不要再次点击控件或在已选值上重新输入导致丢选；若需重选先清空再输入完整名称并点击精确选项）；触发预览/生成按钮只点击一次并等待 5-30 秒让结果生成，不要连续重复点击；完成后立即 finish。\n"
                    "打开实体查看详情（如客户/发票/报价详情）时点击记录名称或 View 链接，不要点击 Edit/编辑链接（编辑页表单可能没有统计字段或关联列表）；需要修改时才进入 Edit。若弹出未保存更改/离开确认框（如 Please save or cancel your changes / Unsaved changes / Discard Changes / Continue Editing），按当前步骤要求点击 Discard Changes/放弃更改 或 Continue Editing/继续编辑，不要停在确认框；步骤明确要求放弃更改时点击 Discard Changes/放弃更改并等待离开。%s严格边界：只执行『当前这一步』，不要执行后续步骤；完成或无法完成时立刻调用 finish(result='中文说明', success=true/false)。"
                    "绝对不要自行执行用例中的后续步骤。\n"
                    % (description, collector.current_url or entry_url or "", path_hint, entry_url or "", prefix, goal, cleanup_hint)
                )
                step_extend = ACTION_EXTEND
                max_steps = max(6, min(max_steps_per_action, 28))
                timeout_sec = min(240.0, max(5.0, deadline - time.time()))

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
                                "填写字段用 fill_fields/fill_field，下拉用 choose_option，开关用 fill_field('标签','on/off')，点击按钮用 click_text；若缺少步骤要求的字段/列/控件，先检查页面上的显示选项或设置页的功能开关是否启用，保存后返回表单重试；若步骤指向具体行/记录，优先填写表格行内对应列而不是表格外字段；如果本步骤还包含后续删除/清理目标或第二个操作，必须继续完成剩余目标后再 finish；若步骤包含 Save/保存/提交，必须点击并确认保存成功；核对所有明确值后立即 finish。\n"
                                "当前步骤：%s"
                                % (
                                    str(step_error or "步骤未完成")[:300],
                                    missing_hint,
                                    collector.current_url or entry_url or "",
                                    description,
                                )
                            )
                            try:
                                agent._history = None
                                agent._compacted = {}
                            except Exception:
                                pass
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
