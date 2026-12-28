"""Loop-guard wrapper around Browser Use Agent runs."""

from __future__ import annotations

import asyncio
import time
from pathlib import Path
from typing import Any

from runtime_prompts import (
    ASSERT_LOOP_FINALIZE_PROMPT,
    ASSERT_LOOP_RETRY_PROMPT,
    LOOP_FINALIZE_PROMPT,
    LOOP_RETRY_PROMPT,
)


async def run_agent_with_loop_guard(agent: Any, max_steps: int, timeout_sec: float, loop_signal: Path, task: str = "") -> Any:
    """Run Browser Use Agent with a deterministic loop breaker. On a repeated
    read-only observation loop, cancel the run and retry the same step with an
    explicit action-only instruction (up to 2 retries), then fall back to a
    delivery-only turn carrying the current task text."""
    assertion_task = "请核验以下断言" in str(task or "")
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
            prompt = ASSERT_LOOP_RETRY_PROMPT if assertion_task else LOOP_RETRY_PROMPT
            if task:
                prompt += "\n当前步骤：\n" + task
            agent.add_new_task(prompt)
        remaining = max(8.0, deadline - time.time())
        run_timeout = min(timeout_sec, max(20.0, remaining))
        task_obj = asyncio.create_task(
            agent.run(max_steps=max_steps if attempt == 0 else min(max_steps, 20), timeout=run_timeout)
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
    finalize_prompt = ASSERT_LOOP_FINALIZE_PROMPT if assertion_task else LOOP_FINALIZE_PROMPT
    if task:
        finalize_prompt += "\n当前步骤（必须依据它判断，对话历史中其他步骤的完成说明不适用于本步骤）：\n" + task
    agent.add_new_task(finalize_prompt)
    return await asyncio.wait_for(agent.run(max_steps=3, timeout=35), timeout=45)
