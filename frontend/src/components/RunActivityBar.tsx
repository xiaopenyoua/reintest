import { useMemo } from "react";
import {
  deriveRunActivityView,
  type RunLoaderCase,
} from "./RunPreparationLoader";
import "./run-activity-bar.css";

export default function RunActivityBar({
  cases,
  stats,
  executionStatus,
  running,
  now,
}: {
  cases: RunLoaderCase[];
  stats?: Record<string, unknown> | null;
  executionStatus?: string;
  running: boolean;
  now: number;
}) {
  const view = useMemo(
    () => deriveRunActivityView(cases, stats, executionStatus, running, now),
    [cases, stats, executionStatus, running, now],
  );
  return (
    <div
      className="run-activity-bar"
      data-tone={view.tone}
      role="status"
      aria-live="polite"
      data-testid="run-activity-bar"
    >
      <span className="run-activity-bar-dot" />
      <span className="run-activity-bar-label">{view.label}</span>
      {view.detail ? (
        <span className="run-activity-bar-detail" title={view.detail}>
          {view.detail}
        </span>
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
