"""Runtime configuration read from the runner environment."""

import os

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
