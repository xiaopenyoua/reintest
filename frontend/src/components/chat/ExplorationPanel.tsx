import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  FileText,
  Globe2,
  ImageOff,
  Info,
  Loader2,
} from "lucide-react";
import type {
  A2UIActionEvent,
  PendingActionSummary,
  SessionEvent,
} from "@reintest/shared";
import { authFetch } from "../../keycloak";
import { useAppNavigate } from "../../useAppNavigate";
import { MarkdownText } from "../MarkdownText";
import { A2UIView } from "../A2UI";
import type { SessionRow } from "../../data/mock";
import { readQuestionsFromArgs, type PendingQuestion } from "../../pending";

export interface ComposerAttachment {
  id: string;
  name: string;
  path: string;
}

export interface OptimisticSend {
  id: string;
  raw: string;
  fullText: string;
  attachments: ComposerAttachment[];
  repo?: string | null;
  status: "sending" | "sent" | "failed";
  baseSeq: number;
}

export interface BrowserStepView {
  id: string;
  title: string;
  status: string;
  pageUrl?: string;
  screenshot?: string;
  error?: string;
  detail?: string;
  durationMs?: number;
  point?: { x: number; y: number };
}

interface PageReadView {
  url: string;
  title?: string;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function pathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

export function explorationData(events: SessionEvent[]) {
  const stepMap = new Map<string, BrowserStepView>();
  const reads: PageReadView[] = [];
  const readSeen = new Set<string>();
  const opened: string[] = [];
  const openedSeen = new Set<string>();
  let filesRead = 0;
  let filesWritten = 0;
  let notes = "";
  let notesUpdatedAt = "";

  for (const event of events) {
    if (event.type === "exploration_notes") {
      const payload = event.payload as Record<string, unknown>;
      if (typeof payload.content === "string") notes = payload.content;
      if (typeof payload.updatedAt === "string") notesUpdatedAt = payload.updatedAt;
    }
    if (event.type === "browser_step") {
      const payload = event.payload as Record<string, unknown>;
      const id = String(payload.id ?? `step-${event.seq}`);
      const previous = stepMap.get(id);
      stepMap.set(id, {
        id,
        title: String(payload.title ?? previous?.title ?? "浏览器步骤"),
        status: String(payload.status ?? previous?.status ?? "running"),
        pageUrl: typeof payload.pageUrl === "string" ? payload.pageUrl : previous?.pageUrl,
        screenshot:
          typeof payload.screenshot === "string" ? payload.screenshot : previous?.screenshot,
        error: typeof payload.error === "string" ? payload.error : previous?.error,
        detail: typeof payload.detail === "string" ? payload.detail : previous?.detail,
        durationMs:
          typeof payload.durationMs === "number" ? payload.durationMs : previous?.durationMs,
        point:
          payload.point &&
          typeof (payload.point as Record<string, unknown>).x === "number" &&
          typeof (payload.point as Record<string, unknown>).y === "number"
            ? {
                x: Number((payload.point as Record<string, unknown>).x),
                y: Number((payload.point as Record<string, unknown>).y),
              }
            : previous?.point,
      });
      if (typeof payload.pageUrl === "string" && !openedSeen.has(payload.pageUrl)) {
        openedSeen.add(payload.pageUrl);
        opened.push(payload.pageUrl);
      }
    }
    if (event.type === "browser_page") {
      const payload = event.payload as Record<string, unknown>;
      const url = typeof payload.url === "string" ? payload.url : "";
      if (url && !openedSeen.has(url)) {
        openedSeen.add(url);
        opened.push(url);
      }
    }
    if (event.type === "web_page_read") {
      const payload = event.payload as Record<string, unknown>;
      const url = typeof payload.url === "string" ? payload.url : "";
      if (url && !readSeen.has(url)) {
        readSeen.add(url);
        reads.push({ url, title: typeof payload.title === "string" ? payload.title : undefined });
      }
    }
    if (event.type === "tool_end") {
      const toolName = String(event.payload.toolName ?? "");
      if (/^(gitea_|get_repo_summary|read_file|read|grep|find|ls)$/.test(toolName) && !event.payload.isError) {
        filesRead += 1;
      }
      if (/^write_file/.test(toolName) && !event.payload.isError) {
        filesWritten += 1;
      }
    }
  }

  const steps = [...stepMap.values()];
  const active = steps.some((step) => step.status === "running");
  const current = [...steps].reverse().find((step) => step.status === "running") ?? steps.at(-1);
  const currentUrl =
    [...opened].reverse()[0] ??
    [...steps].reverse().find((step) => step.pageUrl)?.pageUrl ??
    "";
  const screenshot = [...steps].reverse().find((step) => step.screenshot)?.screenshot;
  return {
    steps,
    reads,
    opened,
    filesRead,
    filesWritten,
    active,
    current,
    currentUrl,
    screenshot,
    notes,
    notesUpdatedAt,
  };
}

function AuthImage({
  sessionId,
  file,
  alt,
}: {
  sessionId: string;
  file: string;
  alt: string;
}) {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    void (async () => {
      const response = await authFetch(
        `/api/v1/sessions/${sessionId}/exploration/${encodeURIComponent(file)}`,
      );
      if (!response.ok || cancelled) return;
      const blob = await response.blob();
      if (cancelled) return;
      objectUrl = URL.createObjectURL(blob);
      setSource(objectUrl);
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [sessionId, file]);
  if (!source) {
    return (
      <div className="browser-image-loading">
        <Loader2 size={18} className="spin" /> 正在加载页面截图…
      </div>
    );
  }
  return <img className="browser-image" src={source} alt={alt} />;
}

function LiveBrowserFrame({
  sessionId,
  active,
  file,
  alt,
}: {
  sessionId?: string;
  active: boolean;
  file?: string;
  alt: string;
}) {
  const [liveSource, setLiveSource] = useState<string | null>(null);
  useEffect(() => {
    if (!sessionId || !active) {
      setLiveSource(null);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let currentUrl: string | null = null;
    const tick = async () => {
      try {
        const response = await authFetch(
          `/api/v1/sessions/${sessionId}/exploration/live.jpg?t=${Date.now()}`,
          { cache: "no-store" },
        );
        if (response.ok && !cancelled) {
          const blob = await response.blob();
          if (blob.size > 0 && !cancelled) {
            const nextUrl = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => {
              if (cancelled) {
                URL.revokeObjectURL(nextUrl);
                return;
              }
              const previous = currentUrl;
              currentUrl = nextUrl;
              setLiveSource(nextUrl);
              if (previous) URL.revokeObjectURL(previous);
            };
            img.onerror = () => URL.revokeObjectURL(nextUrl);
            img.src = nextUrl;
          }
        }
      } catch {
        // keep the previous frame; static screenshots remain available
      }
      if (!cancelled) timer = window.setTimeout(() => void tick(), 140);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [sessionId, active]);

  if (active && liveSource) {
    return <img className="browser-image browser-live-image" src={liveSource} alt={alt} />;
  }
  if (file && sessionId) {
    return <AuthImage sessionId={sessionId} file={file} alt={alt} />;
  }
  if (active) {
    return (
      <div className="browser-skeleton" aria-label="正在打开页面">
        <span className="skeleton-line long" />
        <span className="skeleton-line" />
        <span className="skeleton-line short" />
        <div className="skeleton-cards">
          <span />
          <span />
          <span />
        </div>
      </div>
    );
  }
  return null;
}

export function ExplorationPanel({
  events,
  sessionId,
  repoSummary,
  onAddCode,
  isPreview,
}: {
  events: SessionEvent[];
  sessionId?: string;
  repoSummary: Record<string, unknown> | null;
  onAddCode: () => void;
  isPreview: boolean;
}) {
  const data = explorationData(events);
  const hasActivity =
    data.steps.length > 0 ||
    data.reads.length > 0 ||
    data.opened.length > 0 ||
    data.filesWritten > 0;

  return (
    <div className="panel-body exploration-body">
      <div className="panel-summary">
        <span>
          {!hasActivity
            ? "尚未打开"
            : [
                data.steps.length ? `${data.steps.length} 步` : "",
                data.reads.length ? `${data.reads.length} 页读取` : "",
                data.filesRead ? `${data.filesRead} 个文件读取` : "",
                data.filesWritten ? `${data.filesWritten} 个文件写入` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
        </span>
        <Info size={14} />
      </div>

      <div className="browser-frame">
        <div className="browser-bar">
          <span className="browser-dots">
            <i />
            <i />
            <i />
          </span>
          <span className="browser-address">
            {data.currentUrl
              ? `${hostOf(data.currentUrl)}${pathOf(data.currentUrl)}`
              : "about:blank"}
          </span>
          <span className={`browser-state ${data.active ? "active" : ""}`}>
            {data.active ? "Live" : data.currentUrl ? "已关闭" : "未打开"}
          </span>
        </div>
        <div className="browser-canvas">
          {!isPreview && (data.active || data.screenshot) ? (
            <>
              <LiveBrowserFrame
                sessionId={sessionId}
                active={data.active}
                file={data.screenshot}
                alt={data.current?.title ?? "浏览器截图"}
              />
              {data.active && data.current?.point && (
                <span
                  key={`${data.current.id}-${data.current.status}`}
                  className="browser-cursor-dot"
                  style={{
                    left: `${(data.current.point.x / 1440) * 100}%`,
                    top: `${(data.current.point.y / 900) * 100}%`,
                  }}
                />
              )}
            </>
          ) : !data.active && data.currentUrl ? (
            <div className="browser-empty">
              <span className="browser-closed-chip">
                <ImageOff size={13} /> 浏览器已关闭
              </span>
            </div>
          ) : (
            <div className="browser-empty">
              <Globe2 size={22} />
              <span>当 Agent 打开应用时，浏览器会在这里实时显示。</span>
            </div>
          )}
        </div>
        <div className="browser-caption">
          <span className={`step-state ${data.current?.status ?? "idle"}`}>
            {data.current?.status === "error" ? (
              <AlertCircle size={13} />
            ) : data.current?.status === "running" ? (
              <Loader2 size={13} className="spin" />
            ) : (
              <CheckCircle2 size={13} />
            )}
          </span>
          <span className="browser-caption-text">
            {data.current?.title ??
              (data.currentUrl ? "浏览器已关闭" : "等待 Agent 打开应用")}
          </span>
          {data.active && <Loader2 size={13} className="spin muted-icon" />}
        </div>
      </div>

      {data.notes && (
        <section className="explore-section exploration-notes-section">
          <div className="explore-section-head">
            <h4>Exploration Notes</h4>
            <span>{data.active ? "实时更新" : data.notesUpdatedAt ? "探索笔记" : ""}</span>
          </div>
          <div className="exploration-notes-card">
            <MarkdownText text={data.notes} />
          </div>
        </section>
      )}

      {data.opened.length > 0 && (
        <section className="explore-section">
          <div className="explore-section-head">
            <h4>已打开页面</h4>
            {data.opened[0] && <span>{hostOf(data.opened[0])}</span>}
          </div>
          <div className="explore-list">
            {data.opened.map((url) => (
              <div className="explore-row" key={url}>
                <Globe2 size={14} />
                <span className="explore-path">{pathOf(url)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="explore-section">
        <div className="explore-section-head">
          <h4>已读取页面</h4>
          <span>以文本方式在浏览器外获取</span>
        </div>
        {data.reads.length ? (
          <div className="explore-list">
            {data.reads.map((page) => (
              <div className="explore-row" key={page.url}>
                <Globe2 size={14} />
                <span className="explore-path">
                  {hostOf(page.url)} {pathOf(page.url)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="explore-empty">还没有读取页面。给 Agent 一个 URL 后，它读过的页面会显示在这里。</div>
        )}
      </section>

      <section className="explore-section">
        <div className="explore-section-head">
          <h4>代码</h4>
        </div>
        {repoSummary ? (
          <div className="explore-code">
            <Code2 size={14} />
            <div>
              <strong>{String(repoSummary.repoFullName ?? "Gitea 仓库")}</strong>
              <span>Agent 读取过的代码会显示在这里。</span>
            </div>
          </div>
        ) : (
          <div className="explore-code-empty">
            <span>还没有关联仓库。在对话中给 Agent 一个 Gitea 仓库，它读过的代码会显示在这里。</span>
            <button className="secondary-button" onClick={onAddCode}>
              添加
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

export function SuggestedCards({
  passed = 0,
  failed = 0,
  total = 0,
  lastActivity,
  failedCases = [],
  repoName = null,
  docs = [],
  onFailures,
  onAddRepo,
  onUploadFile,
}: {
  passed?: number;
  failed?: number;
  total?: number;
  lastActivity?: string;
  failedCases?: Array<{ caseKey: string; title: string }>;
  repoName?: string | null;
  docs?: ComposerAttachment[];
  onFailures?: () => void;
  onAddRepo?: () => void;
  onUploadFile?: (file: File) => void | Promise<void>;
}) {
  const fileInput = useRef<HTMLInputElement | null>(null);

  const passRate =
    total > 0 ? Math.max(0, Math.min(100, Math.round((passed / total) * 100))) : 0;
  const failRate =
    total > 0 ? Math.max(0, Math.min(100 - passRate, Math.round((failed / total) * 100))) : 0;
  const sourceCount = (repoName ? 1 : 0) + (docs.length ? 1 : 0);
  const sourceRate = Math.min(100, Math.round((sourceCount / 2) * 100));
  const docRate = Math.min(100, Math.round((docs.length / 2) * 100));

  return (
    <div className="suggested">
      <div className="suggested-head">建议</div>
      <div className="suggested-cards">
        <button
          type="button"
          className="suggested-card"
          onClick={() => onFailures?.()}
        >
          <div className="suggested-card-preview">
            <div className="suggested-card-top">
              <span>最近结果</span>
              <span className={`suggested-badge ${failed > 0 ? "fail" : ""}`}>
                {failed > 0 ? `${failed} 条失败` : total > 0 ? "无失败" : "未运行"}
              </span>
            </div>
            <div className="suggested-case-list">
              {failedCases.length > 0 ? (
                failedCases.map((item) => (
                  <div className="suggested-case-row" key={item.caseKey}>
                    <span className="suggested-case-dot" />
                    <span>{item.title}</span>
                  </div>
                ))
              ) : (
                <div className="suggested-placeholder">
                  <span />
                  <span />
                </div>
              )}
            </div>
            <span className="suggested-chip">/failures</span>
          </div>
          <div className="suggested-card-foot">
            <strong>{failed > 0 ? `处理 ${failed} 条失败` : "暂无失败用例"}</strong>
            <div className="suggested-progress">
              <span className="pass" style={{ width: `${passRate}%` }} />
              <span className="fail" style={{ width: `${failRate}%` }} />
            </div>
            <span className="suggested-meta">
              {total > 0
                ? `${passed}/${total} 通过${lastActivity ? ` · 最近运行 ${lastActivity}` : ""}`
                : "还没有运行记录"}
            </span>
          </div>
        </button>

        <button
          type="button"
          className="suggested-card"
          onClick={() => onAddRepo?.()}
        >
          <div className="suggested-card-preview">
            <div className="suggested-card-top">
              <span>来源</span>
            </div>
            <div className="suggested-rows">
              <div className="suggested-row">
                <span>
                  <Code2 size={12} /> 代码
                </span>
                <span className="suggested-row-value">{repoName || "暂无"}</span>
              </div>
              <div className="suggested-row">
                <span>
                  <FileText size={12} /> 文档
                </span>
                <span className="suggested-row-value">
                  {docs.length ? `${docs.length} 份` : "暂无"}
                </span>
              </div>
            </div>
            <span className="suggested-chip">添加代码仓库</span>
          </div>
          <div className="suggested-card-foot">
            <strong>{repoName ? "阅读代码" : "添加代码仓库"}</strong>
            <div className="suggested-progress">
              <span className="pass" style={{ width: `${sourceRate}%` }} />
            </div>
            <span className="suggested-meta">{sourceCount}/2 个来源</span>
          </div>
        </button>

        <button
          type="button"
          className="suggested-card"
          onClick={() => fileInput.current?.click()}
        >
          <div className="suggested-card-preview">
            <div className="suggested-card-top">
              <span>文档</span>
            </div>
            <div className="suggested-case-list">
              {docs.length > 0 ? (
                docs.slice(0, 2).map((item) => (
                  <div className="suggested-case-row" key={item.id}>
                    <span className="suggested-doc-dot" />
                    <span>{item.name}</span>
                  </div>
                ))
              ) : (
                <div className="suggested-placeholder">
                  <span />
                  <span />
                  <span />
                </div>
              )}
            </div>
            <span className="suggested-chip">附加</span>
          </div>
          <div className="suggested-card-foot">
            <strong>添加规格文档</strong>
            <div className="suggested-progress">
              <span className="pass" style={{ width: `${docRate}%` }} />
            </div>
            <span className="suggested-meta">{docs.length} 份文档</span>
          </div>
        </button>
        <input
          ref={fileInput}
          type="file"
          className="suggested-file-input"
          tabIndex={-1}
          aria-hidden="true"
          accept=".md,.txt,.pdf,.doc,.docx,.json,.yml,.yaml,.csv,.png,.jpg,.jpeg,.gif,.webp,.svg"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onUploadFile?.(file);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

export function SessionTranscript({ session }: { session?: SessionRow }) {
  return (
    <div className="transcript">
      <div className="session-heading">{session?.title ?? "Session"}</div>

      <div className="step-card">
        <details open>
          <summary>1 步完成 <ChevronDown size={14} /></summary>
          <div className="qa-line">https://example.com 是公开页面，我按“无需登录”来建项目，可以吗？</div>
          <div className="qa-answer">无需登录 <span>(Recommended)</span></div>
          <div className="qa-line">“正常”的标准按哪种来判断？</div>
          <div className="qa-answer">按当前页面为准 <span>(Recommended)</span></div>
        </details>
      </div>

      <div className="tool-card">
        <div className="tool-card-title"><span className="tiny-glyph">▣</span> Created example.com</div>
        <div className="tool-card-sub">example.com</div>
      </div>

      <div className="step-card row-between">
        <details open>
          <summary>18 步完成 <ChevronDown size={14} /></summary>
          <div className="qa-line">首页已没有“More information”链接，现在唯一的链接是“Learn more”（指向 IANA 的 Example Domains 页面）。测试用例怎么写？</div>
          <div className="qa-answer">改测 Learn more <span>(Recommended)</span></div>
        </details>
        <button className="text-button">查看浏览器</button>
      </div>

      <div className="waiting-card">
        <div className="waiting-head">
          <span className="waiting-icon">◷</span>
          <strong>等待你 · 5 步</strong>
          <ChevronDown size={14} />
        </div>
        <div className="waiting-inner">
          <details open>
            <summary>1 file read · 3 files written <ChevronDown size={14} /></summary>
            <div className="task-line"><span className="task-pencil">✎</span> Updating test case HOME-TITLE <ChevronRight size={13} /></div>
            <div className="task-line"><span className="task-pencil">✎</span> Updating test case HOME-LEARN-MORE-LINK <ChevronRight size={13} /></div>
            <div className="task-line"><span className="task-book">▤</span> Reading the project’s notes <ChevronRight size={13} /></div>
            <div className="task-line"><span className="task-book">▤</span> Updating the project’s notes <ChevronRight size={13} /></div>
          </details>
        </div>
        <div className="waiting-ok">
          <span className="ok-icon">✓</span>
          <div>
            <strong>正在将测试用例保存到 Reintest</strong>
            <div className="muted small">等待你的确认</div>
          </div>
          <ChevronDown size={14} />
        </div>
      </div>

      <div className="plan-change-card">
        <div className="plan-change-title">✳ 2 changes to the Test Plan</div>
        <div className="plan-change-sub">
          来自本次会话的 Agent。在你应用之前，现有测试保持不变。
        </div>
        <div className="plan-change-actions">
          <button className="secondary-button">查看变更</button>
          <button className="secondary-button">拒绝</button>
          <button className="primary-button">应用并运行 2 条测试</button>
          <button className="icon-button bordered">⌄</button>
        </div>
      </div>
    </div>
  );
}

