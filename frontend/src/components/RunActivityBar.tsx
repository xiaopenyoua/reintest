import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deriveRunActivityView,
  type RunLoaderCase,
} from "./RunPreparationLoader";
import {
  deriveRunNarration,
  selectRunFocus,
  type RunFocus,
  type RunFocusCase,
  type RunNarration,
} from "./run-live-focus";
import "./run-activity-bar.css";

interface OutcomeBanner {
  id: string;
  caseTitle: string;
  status: "passed" | "failed";
  summary?: string | null;
}

export default function RunActivityBar({
  cases,
  stats,
  executionStatus,
  now,
  focus,
  followPaused,
}: {
  cases: RunFocusCase[];
  stats?: Record<string, unknown> | null;
  executionStatus?: string;
  now: number;
  focus?: RunFocus | null;
  followPaused?: boolean;
}) {
  const base = useMemo(
    () =>
      deriveRunActivityView(
        cases as RunLoaderCase[],
        stats,
        executionStatus,
        now,
      ),
    [cases, stats, executionStatus, now],
  );
  const resolvedFocus = useMemo(
    () => focus ?? selectRunFocus(cases, stats),
    [focus, cases, stats],
  );
  const narration = useMemo(
    () => deriveRunNarration(cases, stats, executionStatus, now),
    [cases, stats, executionStatus, now],
  );

  // Outcome flashes (passed / failed) are queued so a burst of completions
  // still narrates each result instead of only the latest.
  const [outcome, setOutcome] = useState<OutcomeBanner | null>(null);
  const prevStatuses = useRef(new Map<string, string>());
  const queue = useRef<OutcomeBanner[]>([]);
  const timer = useRef<number | null>(null);

  const pump = useCallback(() => {
    if (timer.current !== null) return;
    const next = queue.current.shift();
    if (!next) {
      setOutcome(null);
      return;
    }
    setOutcome(next);
    timer.current = window.setTimeout(
      () => {
        timer.current = null;
        pump();
      },
      next.status === "failed" ? 2600 : 1600,
    );
  }, []);

  useEffect(() => {
    const previous = prevStatuses.current;
    const nextMap = new Map<string, string>();
    for (const item of cases) {
      nextMap.set(item.caseKey, item.status);
      const before = previous.get(item.caseKey);
      if (
        before === "running" &&
        (item.status === "passed" || item.status === "failed")
      ) {
        queue.current.push({
          id: `${item.caseKey}:${item.status}:${Date.now()}`,
          caseTitle: (item.title ?? "").trim() || item.caseKey,
          status: item.status,
          summary:
            item.status === "failed"
              ? item.failureSignature ?? item.failureError ?? null
              : null,
        });
      }
    }
    prevStatuses.current = nextMap;
    if (queue.current.length && timer.current === null) pump();
  }, [cases, pump]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const view: RunNarration = outcome
    ? {
        tone: outcome.status,
        icon: outcome.status === "passed" ? "check" : "cross",
        caseTitle: outcome.caseTitle,
        action:
          outcome.status === "passed"
            ? "用例通过"
            : outcome.summary
              ? `用例失败：${outcome.summary}`
              : "用例失败",
      }
    : narration ??
      (resolvedFocus
        ? {
            tone: "running",
            icon: "spin",
            caseTitle: resolvedFocus.caseTitle,
            action: resolvedFocus.actionText,
            detail:
              [resolvedFocus.stepText, resolvedFocus.page ?? ""]
                .filter(Boolean)
                .join(" · ") || undefined,
          }
        : {
            tone:
              executionStatus === "dispatching" || executionStatus === "running"
                ? "running"
                : "idle",
            icon: "spin",
            action: base.label,
            detail: base.detail || undefined,
            elapsed: base.elapsed || undefined,
            count: base.count || undefined,
          });

  return (
    <div
      className="run-activity-bar"
      role="status"
      aria-live="polite"
      data-testid="run-activity-bar"
      data-tone={view.tone}
      data-icon={view.icon}
      data-paused={followPaused ? "true" : "false"}
      title={[view.caseTitle, view.action, view.detail]
        .filter(Boolean)
        .join(" · ")}
    >
      <span className="run-activity-bar-dot" aria-hidden="true" />
      {view.caseTitle ? (
        <span className="run-activity-bar-case" title={view.caseTitle}>
          {view.caseTitle}
        </span>
      ) : null}
      <span className="run-activity-bar-label" title={view.action}>
        {view.action}
      </span>
      {view.detail ? (
        <span className="run-activity-bar-detail" title={view.detail}>
          {view.detail}
        </span>
      ) : null}
      {view.parallel ? (
        <span className="run-activity-bar-parallel">{view.parallel}</span>
      ) : null}
      {followPaused ? (
        <span className="run-activity-bar-paused">跟随已暂停</span>
      ) : null}
      {view.elapsed ? (
        <span className="run-activity-bar-elapsed">{view.elapsed}</span>
      ) : null}
      {view.count ? (
        <span className="run-activity-bar-count">{view.count}</span>
      ) : null}
    </div>
  );
}
