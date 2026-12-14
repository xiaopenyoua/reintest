import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Loader2,
  Play,
  XCircle,
} from "lucide-react";
import type { ExecutionDetail } from "../pages/RunsPage";
import "./agent-dispatch.css";

type RunCase = ExecutionDetail["cases"][number];

interface CodegenStage {
  key: string;
  label: string;
  status: string;
  durationMs?: number;
  detail?: string;
}

interface CodegenRecord {
  status?: string;
  reused?: boolean;
  model?: string | null;
  error?: string | null;
  chars?: number;
  stages?: CodegenStage[];
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  chainId?: string;
  groupKey?: string;
  orderIndex?: number;
  chainSize?: number;
}

const CASE_STATUS_LABEL: Record<string, string> = {
  pending: "排队",
  running: "运行中",
  passed: "通过",
  failed: "失败",
  skipped: "阻塞",
  error: "失败",
};

function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m${seconds.toString().padStart(2, "0")}s`;
}

function nodeStatus(status: string): "queued" | "running" | "done" | "error" {
  if (status === "passed") return "done";
  if (status === "failed" || status === "error") return "error";
  if (status === "running") return "running";
  return "queued";
}

function CaseIcon({ status, size = 10 }: { status: string; size?: number }) {
  const tone = nodeStatus(status);
  if (tone === "error") return <XCircle size={size} />;
  if (tone === "running") return <Loader2 size={size} className="spin" />;
  if (tone === "done") return <CheckCircle2 size={size} />;
  return <CircleDashed size={size} />;
}

function stepsOf(item: RunCase) {
  return item.steps ?? [];
}

type CodegenState = {
  tone: "queued" | "running" | "done" | "reused" | "error" | "none";
  label: string;
  durationMs?: number;
};

function codegenStateOf(item: RunCase, codegen?: CodegenRecord): CodegenState {
  if (
    codegen?.status === "error" ||
    (!codegen && /脚本生成失败/.test(item.failureError ?? "")) ||
    (!codegen && item.failureClass === "agent_error")
  ) {
    return { tone: "error", label: "生成失败" };
  }
  if (codegen?.status === "running") return { tone: "running", label: "生成中" };
  if (codegen?.status === "queued") return { tone: "queued", label: "排队" };
  if (codegen?.status === "reused") return { tone: "reused", label: "复用" };
  if (codegen?.status === "done") {
    return { tone: "done", label: "已生成", durationMs: codegen.durationMs };
  }
  return { tone: "none", label: "无记录" };
}

function codegenStatusLabel(record?: CodegenRecord): string {
  if (!record) return "未触发生成";
  if (record.status === "running") return "生成中";
  if (record.status === "queued") return "排队中";
  if (record.status === "done") return "已生成";
  if (record.status === "reused") return "复用已有脚本";
  if (record.status === "error") return "生成失败";
  return "待生成";
}

function chainTone(index: number): string {
  return `chain-tone-${index % 6}`;
}

interface ChainGroup {
  id: string;
  groupKey?: string;
  cases: RunCase[];
  startedAt: string;
}

export function RunDispatchView({
  detail,
  now,
}: {
  detail: ExecutionDetail;
  now: number;
}) {
  const { execution, cases } = detail;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sideCollapsed, setSideCollapsed] = useState(true);
  const [sideTouched, setSideTouched] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedId(null);
  }, [execution.id]);

  useEffect(() => {
    const target = boardRef.current;
    if (!target) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (sideTouched || !entry) return;
      setSideCollapsed(entry.contentRect.width < 900);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [sideTouched]);

  const toggleSide = (collapsed: boolean) => {
    setSideTouched(true);
    setSideCollapsed(collapsed);
  };

  const selectCase = (id: string) => {
    setSelectedId(id);
    if (sideCollapsed) toggleSide(false);
  };

  const running =
    execution.status === "dispatching" || execution.status === "running";
  const passed = cases.filter((item) => item.status === "passed").length;
  const failed = cases.filter(
    (item) => item.status === "failed" || item.status === "error",
  ).length;
  const active = cases.filter((item) => item.status === "running").length;
  const pending = cases.filter((item) => item.status === "pending").length;

  const selected =
    cases.find((item) => item.id === selectedId) ??
    cases.find((item) => item.status === "running") ??
    cases.find((item) => item.status === "failed") ??
    cases[0] ??
    null;

  const elapsed =
    (running ? now : new Date(execution.updatedAt).getTime()) -
    new Date(execution.createdAt).getTime();

  const codegenByCase = useMemo(() => {
    const stats = execution.stats as
      | { codegen?: Record<string, CodegenRecord> }
      | null
      | undefined;
    return stats?.codegen ?? {};
  }, [execution.stats]);

  const codegenValues = Object.values(codegenByCase);
  const codegenDone = codegenValues.filter((item) => item.status === "done").length;
  const codegenReused = codegenValues.filter(
    (item) => item.status === "reused",
  ).length;
  const codegenRunning =
    codegenValues.filter((item) => item.status === "running").length +
    codegenValues.filter((item) => item.status === "queued").length;
  const codegenFailedCases = cases.filter(
    (item) => codegenStateOf(item, codegenByCase[item.caseKey]).tone === "error",
  ).length;
  const codegenSeen = codegenValues.length > 0 || codegenFailedCases > 0;

  const selectedCodegen = selected ? codegenByCase[selected.caseKey] : undefined;
  const selectedCodegenError =
    selectedCodegen?.error ??
    (selected && codegenStateOf(selected, selectedCodegen).tone === "error"
      ? (selected.failureError ?? null)
      : null);
  const selectedCodegenStatus = selectedCodegen
    ? codegenStatusLabel(selectedCodegen)
    : selected && codegenStateOf(selected, selectedCodegen).tone === "error"
      ? "生成失败"
      : "未触发生成";
  const selectedCodegenStatusClass =
    selectedCodegen?.status ??
    (selected && codegenStateOf(selected, selectedCodegen).tone === "error"
      ? "error"
      : "none");

  const hasChainData = cases.some(
    (item) => Boolean(codegenByCase[item.caseKey]?.chainId),
  );
  const chains = useMemo<ChainGroup[]>(() => {
    if (!hasChainData) {
      return [
        {
          id: `ungrouped:${execution.id}`,
          groupKey: undefined,
          cases,
          startedAt: "",
        },
      ];
    }
    const map = new Map<string, ChainGroup>();
    for (const item of cases) {
      const codegen = codegenByCase[item.caseKey];
      if (!codegen?.chainId) continue;
      const entry = map.get(codegen.chainId) ?? {
        id: codegen.chainId,
        groupKey: codegen.groupKey,
        cases: [],
        startedAt: codegen.startedAt ?? "",
      };
      entry.cases.push(item);
      if (codegen.startedAt && (!entry.startedAt || codegen.startedAt < entry.startedAt)) {
        entry.startedAt = codegen.startedAt;
      }
      map.set(codegen.chainId, entry);
    }
    const grouped = [...map.values()]
      .map((entry) => ({
        ...entry,
        cases: [...entry.cases].sort(
          (a, b) =>
            (codegenByCase[a.caseKey]?.orderIndex ?? 0) -
            (codegenByCase[b.caseKey]?.orderIndex ?? 0),
        ),
      }))
      .sort(
        (a, b) =>
          a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id),
      );
    return grouped;
  }, [cases, codegenByCase, execution.id, hasChainData]);

  const chainActivity = (chain: ChainGroup) => {
    const generating = chain.cases.find(
      (item) => codegenByCase[item.caseKey]?.status === "running",
    );
    if (generating) return `正在写脚本：${generating.title || generating.caseKey}`;
    const executing = chain.cases.find((item) => item.status === "running");
    if (executing) return `正在跑测试：${executing.title || executing.caseKey}`;
    const queued = chain.cases.find(
      (item) => codegenByCase[item.caseKey]?.status === "queued",
    );
    if (queued) return `等待生成：${queued.title || queued.caseKey}`;
    const failedRun = chain.cases.find(
      (item) => item.status === "failed" || item.status === "error",
    );
    if (failedRun) return `测试失败：${failedRun.title || failedRun.caseKey}`;
    const failedCase = chain.cases.find(
      (item) => codegenStateOf(item, codegenByCase[item.caseKey]).tone === "error",
    );
    if (failedCase) return `脚本生成失败：${failedCase.title || failedCase.caseKey}`;
    const allDone = chain.cases.every((item) =>
      ["passed", "failed", "skipped", "error"].includes(item.status),
    );
    if (allDone) return "链已完成";
    const scriptReady = chain.cases.every((item) => {
      const tone = codegenStateOf(item, codegenByCase[item.caseKey]).tone;
      return tone === "done" || tone === "reused";
    });
    if (scriptReady) return "脚本已就绪 · 等待 Runner";
    return "等待调度";
  };

  return (
    <div className="run-dispatch-view">
      <div className="dd-deck run-dispatch-deck">
        <header className="dd-head">
          <div className="dd-head-left">
            <span className="dd-head-mark">
              <Activity size={15} />
            </span>
            <span className="dd-head-text">
              <span className="dd-kicker">RUN EXECUTION</span>
              <strong>{running ? "LIVE RUN TRACE" : "RUN TRACE"}</strong>
            </span>
          </div>
          <span className={`dd-live-pill ${running ? "on" : ""}`}>
            <i />
            {running ? "LIVE" : "FINISHED"}
          </span>
        </header>

        <div className="dd-stats">
          <span>
            <em>CASES</em>
            <strong>{cases.length}</strong>
          </span>
          <span>
            <em>PASSED</em>
            <strong>{passed}</strong>
          </span>
          <span className={failed ? "warn" : ""}>
            <em>FAILED</em>
            <strong>{failed}</strong>
          </span>
          <span>
            <em>ACTIVE</em>
            <strong>{active + pending}</strong>
          </span>
          <span>
            <em>TIME</em>
            <strong>{formatDuration(elapsed) || "—"}</strong>
          </span>
        </div>

        <div className="run-dispatch-phases">
          <div className="run-dispatch-phase">
            <span className="run-dispatch-phase-icon agent">
              <Bot size={13} />
            </span>
            <span className="run-dispatch-phase-text">
              <strong>① 生成脚本</strong>
              <span>Generator 模型 · 组内并发生成（≤3）· 组间并行（≤6）</span>
            </span>
            <span className="run-dispatch-phase-meta">
              {codegenSeen
                ? `${codegenDone} 完成 · ${codegenReused} 复用 · ${codegenFailedCases} 失败${
                    codegenRunning ? ` · ${codegenRunning} 进行中` : ""
                  }${codegenValues.length === 0 ? "（旧运行无阶段明细）" : ""}`
                : "本次运行没有记录脚本生成"}
            </span>
          </div>
          <span className="run-dispatch-phase-arrow">→</span>
          <div className="run-dispatch-phase">
            <span className="run-dispatch-phase-icon runner">
              <Play size={12} />
            </span>
            <span className="run-dispatch-phase-text">
              <strong>② 执行测试</strong>
              <span>Runner · 链内串行 · 链间并行（≤3）</span>
            </span>
            <span className="run-dispatch-phase-meta">
              {cases.length} 用例 · {active + pending} 进行中
            </span>
          </div>
        </div>

        <div className="run-chain-board-wrap" ref={boardRef}>
          <div
            className={`run-chain-board ${sideCollapsed ? "side-collapsed" : ""}`}
          >
            {chains.map((chain, chainIndex) => {
              const scriptFinished = chain.cases.filter((item) => {
                const tone = codegenStateOf(item, codegenByCase[item.caseKey]).tone;
                return tone === "done" || tone === "reused" || tone === "error";
              }).length;
              const scriptReady = chain.cases.filter((item) => {
                const tone = codegenStateOf(item, codegenByCase[item.caseKey]).tone;
                return tone === "done" || tone === "reused";
              }).length;
              const codegenError = chain.cases.filter(
                (item) =>
                  codegenStateOf(item, codegenByCase[item.caseKey]).tone === "error",
              ).length;
              const codegenRunning = chain.cases.some(
                (item) => codegenByCase[item.caseKey]?.status === "running",
              );
              const codegenQueued = chain.cases.some(
                (item) => codegenByCase[item.caseKey]?.status === "queued",
              );
              const codegenSettled = !codegenRunning && !codegenQueued;
              const codegenStatus = !hasChainData
                ? "none"
                : codegenRunning
                  ? "running"
                  : codegenQueued
                    ? "queued"
                    : codegenError
                      ? "error"
                      : "done";

              const execFinished = chain.cases.filter((item) =>
                ["passed", "failed", "skipped", "error"].includes(item.status),
              ).length;
              const runnerRunning = chain.cases.some(
                (item) => item.status === "running",
              );
              const runnerQueued = chain.cases.some(
                (item) => item.status === "pending",
              );
              const runnerFailed = chain.cases.some(
                (item) => item.status === "failed" || item.status === "error",
              );
              const runnerStatus = runnerRunning
                ? "running"
                : runnerFailed
                  ? "error"
                  : execFinished === chain.cases.length
                    ? "done"
                    : runnerQueued
                      ? "queued"
                      : "idle";
              const showRunner =
                !hasChainData ||
                (codegenSettled && (scriptReady > 0 || codegenError === 0));
              const generatingCase = chain.cases.find(
                (item) => codegenByCase[item.caseKey]?.status === "running",
              );
              const queuedCase = chain.cases.find(
                (item) => codegenByCase[item.caseKey]?.status === "queued",
              );
              const codegenActivity = generatingCase
                ? `正在写脚本：${generatingCase.title || generatingCase.caseKey}`
                : queuedCase
                  ? `等待生成：${queuedCase.title || queuedCase.caseKey}`
                  : codegenError
                    ? `${codegenError} 条脚本生成失败`
                    : "";
              const linkLabel = !hasChainData
                ? ""
                : !codegenSettled
                  ? `等待脚本全部就绪 · ${scriptFinished}/${chain.cases.length}`
                  : codegenError
                    ? `${scriptReady}/${chain.cases.length} 条脚本就绪 · ${codegenError} 条生成失败`
                    : runnerRunning
                      ? "脚本就绪 → 执行中"
                      : runnerStatus === "done"
                        ? "脚本就绪 → 执行完成"
                        : runnerFailed
                          ? "脚本就绪 → 执行有失败"
                          : "脚本就绪 → 开始执行";

              return (
                <section
                  key={chain.id}
                  className={`run-branch ${chainTone(chainIndex)}`}
                >
                  {hasChainData && (
                    <div className="run-branch-box codegen">
                      <header className="run-branch-head">
                        <span className="run-branch-stage">
                          <Bot size={11} /> 写脚本
                        </span>
                        <strong>链 {chainIndex + 1}</strong>
                        <span className={`run-branch-pill ${codegenStatus}`}>
                          {codegenStatus === "running"
                            ? "生成中"
                            : codegenStatus === "queued"
                              ? "排队"
                              : codegenStatus === "error"
                                ? "有失败"
                                : "已就绪"}
                        </span>
                      </header>
                      <div className="run-branch-sub">
                        <span
                          className="run-branch-group"
                          title={chain.groupKey ?? undefined}
                        >
                          {chain.groupKey ?? "—"}
                        </span>
                        <span className="run-branch-count">
                          {scriptReady}/{chain.cases.length} 已生成
                          {codegenError ? ` · ${codegenError} 失败` : ""}
                        </span>
                      </div>
                      <div className="run-branch-progress" aria-hidden="true">
                        <span
                          style={{
                            width: `${(scriptFinished / chain.cases.length) * 100}%`,
                          }}
                        />
                      </div>
                      <div className="run-branch-chips">
                        {chain.cases.map((item, index) => {
                          const state = codegenStateOf(
                            item,
                            codegenByCase[item.caseKey],
                          );
                          return (
                            <button
                              key={`codegen:${item.id}`}
                              type="button"
                              className={`chain-chip codegen tone-${state.tone} ${
                                selected?.id === item.id ? "selected" : ""
                              }`}
                              title={`${item.title || item.caseKey} · ${state.label}${
                                state.durationMs
                                  ? ` · ${formatDuration(state.durationMs)}`
                                  : ""
                              }`}
                              onClick={() => selectCase(item.id)}
                            >
                              <span className="chain-chip-icon">
                                {state.tone === "running" ? (
                                  <Loader2 size={9} className="spin" />
                                ) : state.tone === "error" ? (
                                  <XCircle size={9} />
                                ) : state.tone === "done" ||
                                  state.tone === "reused" ? (
                                  <CheckCircle2 size={9} />
                                ) : (
                                  <CircleDashed size={9} />
                                )}
                              </span>
                              <span className="chain-chip-index">#{index + 1}</span>
                              <span className="chain-chip-text">{state.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      {codegenActivity && (
                        <div className="run-chain-activity">
                          {codegenActivity}
                        </div>
                      )}
                    </div>
                  )}

                  {hasChainData && (
                    <div
                      className={`run-branch-link ${codegenSettled ? "ready" : ""}`}
                    >
                      <span className="run-branch-link-line" aria-hidden="true" />
                      <span className="run-branch-link-label">{linkLabel}</span>
                      {codegenSettled && showRunner && (
                        <ArrowDown size={10} className="run-branch-link-arrow" />
                      )}
                    </div>
                  )}

                  {showRunner && (
                    <div className="run-branch-box runner">
                      <header className="run-branch-head">
                        <span className="run-branch-stage">
                          <Play size={10} /> {hasChainData ? "跑测试" : "执行结果"}
                        </span>
                        <strong>
                          {hasChainData ? `链 ${chainIndex + 1}` : "本次运行"}
                        </strong>
                        <span className={`run-branch-pill ${runnerStatus}`}>
                          {runnerStatus === "running"
                            ? "执行中"
                            : runnerStatus === "queued"
                              ? "排队"
                              : runnerStatus === "error"
                                ? "有失败"
                                : runnerStatus === "done"
                                  ? "完成"
                                  : "等待"}
                        </span>
                      </header>
                      <div className="run-branch-sub">
                        <span className="run-branch-group">
                          {hasChainData
                            ? `${execFinished}/${chain.cases.length} 已执行`
                            : running
                              ? "等待链分组数据"
                              : "旧运行未记录链分组与生成过程"}
                        </span>
                        {hasChainData && (
                          <span className="run-branch-count">
                            {execFinished}/{chain.cases.length}
                          </span>
                        )}
                      </div>
                      {(!running || hasChainData) && (
                        <div
                          className="run-branch-progress exec"
                          aria-hidden="true"
                        >
                          <span
                            style={{
                              width: `${(execFinished / chain.cases.length) * 100}%`,
                            }}
                          />
                        </div>
                      )}
                      {!hasChainData && (
                        <div className="run-chain-legacy">
                          {running
                            ? "正在等待调度：链分组与写脚本进度会在生成任务启动后出现。"
                            : "旧运行没有记录脚本生成过程与链分组，下面按用例展示执行结果。"}
                        </div>
                      )}
                      {(hasChainData || !running) && (
                      <div className="run-branch-chips serial">
                        {chain.cases.map((item, index) => (
                          <span className="chain-serial-item" key={`run:${item.id}`}>
                            <button
                              type="button"
                              className={`chain-chip runner tone-${nodeStatus(item.status)} ${
                                item.status === "running" ? "is-running" : ""
                              } ${selected?.id === item.id ? "selected" : ""}`}
                              title={`${item.title || item.caseKey} · ${
                                CASE_STATUS_LABEL[item.status] ?? item.status
                              } · ${stepsOf(item).length} 步`}
                              onClick={() => selectCase(item.id)}
                            >
                              <span className="chain-chip-icon">
                                {nodeStatus(item.status) === "running" ? (
                                  <Loader2 size={9} className="spin" />
                                ) : nodeStatus(item.status) === "error" ? (
                                  <XCircle size={9} />
                                ) : nodeStatus(item.status) === "done" ? (
                                  <CheckCircle2 size={9} />
                                ) : (
                                  <CircleDashed size={9} />
                                )}
                              </span>
                              <span className="chain-chip-index">#{index + 1}</span>
                              <span className="chain-chip-text">
                                {CASE_STATUS_LABEL[item.status] ?? item.status}
                              </span>
                            </button>
                            {hasChainData && index < chain.cases.length - 1 && (
                              <span className="chain-serial-arrow" aria-hidden="true">
                                →
                              </span>
                            )}
                          </span>
                        ))}
                      </div>
                      )}
                      {(!running || hasChainData) && (
                        <div className="run-chain-activity">
                          {chainActivity(chain)}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </div>

          {!sideCollapsed && (
            <aside className="run-dispatch-side">
              <div className="run-dispatch-side-head">
                <span className="run-dispatch-side-title">用例详情</span>
                <button
                  type="button"
                  className="run-dispatch-side-toggle"
                  title="收起详情"
                  aria-label="收起详情"
                  onClick={() => toggleSide(true)}
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              <select
                className="run-dispatch-case-select"
                value={selected?.id ?? ""}
                onChange={(event) => {
                  if (event.target.value) selectCase(event.target.value);
                  else setSelectedId(null);
                }}
                aria-label="选择用例查看详情"
                title={selected ? selected.title || selected.caseKey : undefined}
              >
                {cases.map((item) => (
                  <option value={item.id} key={item.id}>
                    {CASE_STATUS_LABEL[item.status] ?? item.status} ·{" "}
                    {item.title || item.caseKey}
                  </option>
                ))}
              </select>

              {selected ? (
                <div className="run-dispatch-side-body">
                  <div className="dd-detail-head">
                    <span
                      className={`dd-detail-avatar tone-${
                        nodeStatus(selected.status) === "error"
                          ? "rose"
                          : nodeStatus(selected.status) === "done"
                            ? "emerald"
                            : "cyan"
                      }`}
                    >
                      <CaseIcon status={selected.status} size={13} />
                    </span>
                    <span className="dd-detail-title">
                      <strong title={selected.title || selected.caseKey}>
                        {selected.title || selected.caseKey}
                      </strong>
                      <span title={selected.caseKey}>{selected.caseKey}</span>
                    </span>
                    <span className={`dd-status ${nodeStatus(selected.status)}`}>
                      <CaseIcon status={selected.status} />
                      {CASE_STATUS_LABEL[selected.status] ?? selected.status}
                    </span>
                  </div>

                  <span
                    className={`run-dispatch-phase-badge tone-${
                      codegenStateOf(selected, selectedCodegen).tone === "error"
                        ? "error"
                        : nodeStatus(selected.status) === "running"
                          ? "agent"
                          : "runner"
                    }`}
                  >
                    {codegenStateOf(selected, selectedCodegen).tone === "error"
                      ? "脚本生成失败（Agent）"
                      : codegenStateOf(selected, selectedCodegen).tone === "running" ||
                          codegenStateOf(selected, selectedCodegen).tone === "queued"
                        ? "Agent 生成脚本中"
                        : nodeStatus(selected.status) === "running"
                          ? "Runner 执行中"
                          : "Runner 已执行"}
                  </span>

                  <div className="run-dispatch-codegen">
                    <div className="run-dispatch-codegen-head">
                      <Bot size={12} />
                      <strong>脚本生成</strong>
                      <span
                        className={`run-dispatch-codegen-status ${selectedCodegenStatusClass}`}
                      >
                        {selectedCodegenStatus}
                      </span>
                    </div>
                    {(selectedCodegen?.model ||
                      selectedCodegen?.durationMs != null ||
                      selectedCodegen?.chars) && (
                      <div className="run-dispatch-codegen-meta">
                        {selectedCodegen?.model && (
                          <span>MODEL {selectedCodegen.model}</span>
                        )}
                        {selectedCodegen?.durationMs != null && (
                          <span>TIME {formatDuration(selectedCodegen.durationMs)}</span>
                        )}
                        {selectedCodegen?.chars ? (
                          <span>CODE {selectedCodegen.chars} 字符</span>
                        ) : null}
                      </div>
                    )}
                    {selectedCodegen?.stages?.length ? (
                      <ol className="run-dispatch-stages">
                        {selectedCodegen.stages.map((stage) => (
                          <li className={stage.status} key={stage.key}>
                            <span className="run-dispatch-stage-icon">
                              {stage.status === "ok" ? (
                                <CheckCircle2 size={10} />
                              ) : stage.status === "error" ? (
                                <XCircle size={10} />
                              ) : stage.status === "running" ? (
                                <Loader2 className="spin" size={10} />
                              ) : (
                                <CircleDashed size={10} />
                              )}
                            </span>
                            <span className="run-dispatch-stage-label">
                              {stage.label}
                            </span>
                            {stage.durationMs != null && (
                              <em>{formatDuration(stage.durationMs)}</em>
                            )}
                            {stage.detail && (
                              <span
                                className="run-dispatch-stage-detail"
                                title={stage.detail}
                              >
                                {stage.detail}
                              </span>
                            )}
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <span className="dd-run-step-empty">
                        {selectedCodegen
                          ? "还没有阶段记录。"
                          : codegenStateOf(selected, selectedCodegen).tone === "error"
                            ? "本次生成失败，但没有阶段明细。"
                            : "本次运行没有记录脚本生成。"}
                      </span>
                    )}
                    {selectedCodegenError && (
                      <p className="dd-run-failure">{selectedCodegenError}</p>
                    )}
                  </div>

                  <div className="run-dispatch-runner">
                    <div className="run-dispatch-codegen-head">
                      <Play size={11} />
                      <strong>执行测试</strong>
                      <span
                        className={`run-dispatch-codegen-status ${nodeStatus(
                          selected.status,
                        )}`}
                      >
                        {CASE_STATUS_LABEL[selected.status] ?? selected.status}
                      </span>
                    </div>

                    <div className="dd-detail-chips">
                      <span>PRIORITY {selected.priority ?? "—"}</span>
                      <span>STEPS {stepsOf(selected).length}</span>
                    </div>

                    {codegenStateOf(selected, selectedCodegen).tone !== "error" &&
                      selected.failureError && (
                        <p className="dd-run-failure">{selected.failureError}</p>
                      )}

                    <div className="dd-run-steps">
                      {stepsOf(selected).length ? (
                        stepsOf(selected).map((step, index) => (
                          <div className="dd-run-step" key={step.id}>
                            <span className="dd-run-step-index">#{index + 1}</span>
                            <span className={`dd-status ${nodeStatus(step.status)}`}>
                              <CaseIcon status={step.status} size={10} />
                            </span>
                            <span className="dd-run-step-text">
                              {step.actualAction ?? "（没有记录实际动作）"}
                            </span>
                            {step.durationMs != null && (
                              <span className="dd-run-step-time">
                                {formatDuration(step.durationMs ?? undefined)}
                              </span>
                            )}
                          </div>
                        ))
                      ) : (
                        <span className="dd-run-step-empty">还没有执行步骤。</span>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <span className="dd-run-step-empty">选择一个用例查看详情。</span>
              )}
            </aside>
          )}

          {sideCollapsed && (
            <button
              type="button"
              className="run-dispatch-side-open"
              title="展开详情"
              aria-label="展开详情"
              onClick={() => toggleSide(false)}
            >
              <ChevronLeft size={14} />
              详情
            </button>
          )}
        </div>

        <footer className="dd-foot">
          <Activity size={11} />
          <span>
            同一链：脚本全部就绪后按顺序执行 · 多链并行 · 节点内 ①写脚本 → ②跑测试 · 测试运行不经过聊天 Agent
          </span>
        </footer>
      </div>
    </div>
  );
}
