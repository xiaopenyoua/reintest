"""Event stream, text utilities, media helpers and small LLM JSON client."""

from __future__ import annotations

import base64
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

from runtime_config import LLM_BASE, LLM_KEY, LLM_MODEL, REASONING

# Keep NDJSON on the original stdout; redirect library/human output to stderr.
_EVENT_FD = os.dup(1)
os.dup2(2, 1)
_event_stream = os.fdopen(_EVENT_FD, "w", encoding="utf-8", buffering=1)
sys.stdout = sys.stderr

try:
    from PIL import Image  # noqa: E402
except Exception:  # pragma: no cover
    Image = None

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


def _execution_timestamp(job: dict[str, Any]) -> str:
    # A deterministic timestamp shared by every case in the same execution, so
    # chained cases (e.g. cross-role setup -> member action -> cleanup) refer to
    # the same self-created record while different executions stay isolated.
    digits = "".join(ch for ch in str(job.get("executionId") or "") if ch.isdigit())
    if digits:
        return digits[:10]
    return time.strftime("%Y%m%d%H%M%S")


def substitute_text(text: str, job: dict[str, Any]) -> str:
    value = str(text or "")
    timestamp = os.environ.get("TEST_TIMESTAMP") or _execution_timestamp(job)
    value = value.replace("<timestamp>", timestamp)
    for key, item in (job.get("variables") or {}).items():
        token = "${" + str(key) + "}"
        if token in value:
            value = value.replace(token, str(item))
    # ${TIMESTAMP} is the standard unique-prefix placeholder in test steps.
    # Prefer the chain/execution-shared value so dependent cases agree.
    shared = _execution_timestamp(job)
    for token in ("${TIMESTAMP}", "${TS}", "${NOW}"):
        if token in value:
            value = value.replace(token, shared)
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
