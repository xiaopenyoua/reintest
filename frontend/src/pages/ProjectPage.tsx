import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Info, PanelRightClose, PanelRightOpen, Plus, X } from "lucide-react";
import type { GiteaRepoSummary, SessionEvent } from "@reintest/shared";
import { authFetch } from "../keycloak";
import { Composer } from "../components/Composer";
import type { PlanGroup, SessionRow } from "../data/mock";

interface ProjectPageProps {
  projectId?: string;
  projectName: string;
  mode: "new" | "session";
  session?: SessionRow;
  events?: SessionEvent[];
  plan: PlanGroup[];
  onSend: (text: string) => void;
  onApply?: () => void;
}

function SetupPanel({
  projectName,
  repoSummary,
  onAddCode,
}: {
  projectName: string;
  repoSummary: Record<string, unknown> | null;
  onAddCode: () => void;
}) {
  return (
    <div className="panel-body">
      <div className="panel-summary">
        <span>1 environment · 0 of 2 sources</span>
        <Info size={14} />
      </div>

      <section className="setup-section">
        <div className="section-head">
          <button className="section-title">Properties <ChevronDown size={14} /></button>
          <button className="text-button">Manage</button>
        </div>
        <div className="setup-card">
          <div className="setup-row">
            <span className="row-icon">◈</span>
            <span className="row-label">Name</span>
            <span className="row-value">{projectName}</span>
          </div>
          <div className="setup-row">
            <span className="row-icon">▣</span>
            <span className="row-label">Type</span>
            <span className="row-value">Frontend</span>
          </div>
        </div>
      </section>

      <section className="setup-section">
        <div className="section-head">
          <button className="section-title">Environments 1 <ChevronDown size={14} /></button>
          <button className="text-button">Manage</button>
        </div>
        <div className="setup-card">
          <div className="env-row">
            <span className="env-icon">◎</span>
            <div className="env-text">
              <strong>default</strong>
              <span>https://example.com/</span>
              <span className="env-account"><i /> No test account</span>
            </div>
            <button className="secondary-button">Add Test Account</button>
            <ChevronRight size={16} className="muted-icon" />
          </div>
        </div>
      </section>

      <section className="setup-section">
        <div className="section-head">
          <button className="section-title">Context <ChevronDown size={14} /></button>
        </div>
        <div className="context-tabs">
          <button className="context-tab active">Sources <span>0 of 2</span></button>
          <button className="context-tab">Test Files <span>0</span></button>
          <button className="context-tab">Outputs <span>1</span></button>
        </div>
        <div className="setup-card context-card">
          <div className="context-row">
            <span className="row-icon">⌘</span>
            <div className="context-text">
              <strong>Code</strong>
              <span>
                {repoSummary
                  ? `${String(repoSummary.repoFullName ?? "Gitea repository")} · ${Array.isArray(repoSummary.techStack) ? repoSummary.techStack.join(", ") : "linked"}`
                  : "None yet. Give the agent a Git repository, like gitea.xa.rdev.tech/you/app"}
              </span>
            </div>
            <button className="secondary-button" onClick={onAddCode}>
              {repoSummary ? "Change" : "Add"}
            </button>
          </div>
          <div className="context-row">
            <span className="row-icon">▤</span>
            <div className="context-text">
              <strong>Docs</strong>
              <span>None yet. Attach PRDs or specs</span>
            </div>
            <button className="secondary-button">Attach</button>
          </div>
        </div>
        <button className="text-button manage-sources">Manage Sources</button>
      </section>
    </div>
  );
}

function PlanPanel({ plan }: { plan: PlanGroup[] }) {
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const group of plan) {
      initial[group.title] = true;
      for (const item of group.cases) initial[item.key] = true;
    }
    return initial;
  });

  const total = plan.reduce((sum, group) => sum + group.cases.length, 0);
  const allChecked = plan.every(
    (group) => checked[group.title] && group.cases.every((item) => checked[item.key]),
  );

  return (
    <div className="panel-body plan-body">
      <div className="plan-toolbar">
        <span className="plan-count">{total} tests <span className="blue">+ {total} from this session</span></span>
        <div className="plan-actions">
          <button className="secondary-button">Apply Only</button>
          <button className="primary-button">Apply and Run {total} Tests <ChevronDown size={14} /></button>
          <button className="icon-button bordered">⋯</button>
        </div>
      </div>

      <div className="plan-tree">
        <div className="plan-group">
          <label className="plan-group-head">
            <input
              type="checkbox"
              checked={allChecked}
              onChange={(event) => {
                const value = event.target.checked;
                const next: Record<string, boolean> = {};
                for (const group of plan) {
                  next[group.title] = value;
                  for (const item of group.cases) next[item.key] = value;
                }
                setChecked(next);
              }}
            />
            <span className="plan-group-name">Homepage</span>
            <span className="muted">{total} tests · New use case</span>
            <span className="new-pill">New use case</span>
          </label>
          <div className="plan-cases">
            {plan.flatMap((group) =>
              group.cases.map((item) => (
                <label key={item.key} className={`plan-case ${checked[item.key] ? "selected" : ""}`}>
                  <input
                    type="checkbox"
                    checked={!!checked[item.key]}
                    onChange={(event) =>
                      setChecked((prev) => ({ ...prev, [item.key]: event.target.checked }))
                    }
                  />
                  <span className={`priority priority-${item.priority.toLowerCase()}`} />
                  <span className="case-title">{item.title}</span>
                  {item.isNew && <span className="new-pill">New</span>}
                  <span className="case-steps">{item.steps} steps</span>
                  <ChevronDown size={14} className="muted-icon" />
                </label>
              )),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SuggestedCards() {
  return (
    <div className="suggested">
      <div className="suggested-head">Suggested</div>
      <div className="suggested-cards">
        <button className="suggested-card">
          <div className="suggested-art art-learn">
            <span className="art-line" />
            <span className="art-line short" />
            <span className="art-tag">/setup</span>
          </div>
          <strong>Learn the app</strong>
          <span>Writes the brief</span>
        </button>
        <button className="suggested-card">
          <div className="suggested-art art-plan">
            <span className="art-line" />
            <span className="art-tag">/plan</span>
          </div>
          <strong>Plan the first tests</strong>
          <span>0 tests</span>
        </button>
        <button className="suggested-card">
          <div className="suggested-art art-code">
            <span className="art-line" />
            <span className="art-tag">Add GitHub Repo</span>
          </div>
          <strong>Read the code</strong>
          <span>0 of 2 sources</span>
        </button>
      </div>
    </div>
  );
}

function SessionTranscript({ session }: { session?: SessionRow }) {
  return (
    <div className="transcript">
      <div className="session-heading">{session?.title ?? "Session"}</div>

      <div className="step-card">
        <details open>
          <summary>Finished in 1 step <ChevronDown size={14} /></summary>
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
          <summary>Finished in 18 steps <ChevronDown size={14} /></summary>
          <div className="qa-line">首页已没有“More information”链接，现在唯一的链接是“Learn more”（指向 IANA 的 Example Domains 页面）。测试用例怎么写？</div>
          <div className="qa-answer">改测 Learn more <span>(Recommended)</span></div>
        </details>
        <button className="text-button">View Browser</button>
      </div>

      <div className="waiting-card">
        <div className="waiting-head">
          <span className="waiting-icon">◷</span>
          <strong>Waiting for you · 5 steps</strong>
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
            <strong>Saving test cases to Reintest</strong>
            <div className="muted small">Waiting for your OK</div>
          </div>
          <ChevronDown size={14} />
        </div>
      </div>

      <div className="plan-change-card">
        <div className="plan-change-title">✳ 2 changes to the Test Plan</div>
        <div className="plan-change-sub">
          From this session’s agent. Your tests stay as they are until you apply.
        </div>
        <div className="plan-change-actions">
          <button className="secondary-button">Review Changes</button>
          <button className="secondary-button">Reject</button>
          <button className="primary-button">Apply and Run 2 Tests</button>
          <button className="icon-button bordered">⌄</button>
        </div>
      </div>
    </div>
  );
}

function textFromEvent(event: SessionEvent): string {
  const payload = event.payload as Record<string, unknown>;
  if (event.type === "user_message") return String(payload.text ?? "");
  if (event.type === "message") {
    const message = payload.message as { role?: string; content?: unknown } | undefined;
    if (!message) return "";
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .map((part) => {
          if (part && typeof part === "object" && "text" in part) {
            return String((part as { text: unknown }).text ?? "");
          }
          return "";
        })
        .join("");
    }
  }
  return "";
}

function RealTranscript({ events }: { events: SessionEvent[] }) {
  if (!events.length) {
    return <div className="transcript real"><div className="empty-panel">Session started. Waiting for the agent…</div></div>;
  }
  return (
    <div className="transcript real">
      {events.map((event) => {
        if (event.type === "user_message") {
          return (
            <div key={event.seq} className="msg msg-user">
              <div className="msg-role">You</div>
              <div className="msg-body">{textFromEvent(event)}</div>
            </div>
          );
        }
        if (event.type === "message") {
          const text = textFromEvent(event);
          const role = (event.payload.message as { role?: string } | undefined)?.role;
          if (!text || role !== "assistant") return null;
          return (
            <div key={event.seq} className={`msg ${role === "assistant" ? "msg-assistant" : "msg-user"}`}>
              <div className="msg-role">{role === "assistant" ? "Reintest" : "You"}</div>
              <div className="msg-body">{text}</div>
            </div>
          );
        }
        if (event.type === "tool_start") {
          return (
            <div key={event.seq} className="tool-card">
              <div className="tool-card-title"><span className="tiny-glyph">⚙</span> Running {String(event.payload.toolName ?? "tool")}…</div>
            </div>
          );
        }
        if (event.type === "tool_end") {
          return (
            <div key={event.seq} className="tool-card">
              <div className="tool-card-title">
                <span className="tiny-glyph">✓</span> {String(event.payload.toolName ?? "tool")} {event.payload.isError ? "failed" : "completed"}
              </div>
            </div>
          );
        }
        if (event.type === "run_started" || event.type === "run_finished") {
          return (
            <div key={event.seq} className="event-line">
              {event.type === "run_started" ? "Agent started" : `Agent ${String(event.payload.stopReason ?? "finished")}`}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}

export function ProjectPage({ projectId, projectName, mode, session, events = [], plan, onSend, onApply }: ProjectPageProps) {
  const [panelTab, setPanelTab] = useState<"setup" | "exploration" | "plan">(
    mode === "session" ? "plan" : "setup",
  );
  const [value, setValue] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [repoPickerOpen, setRepoPickerOpen] = useState(false);
  const [repos, setRepos] = useState<GiteaRepoSummary[]>([]);
  const [repoBusy, setRepoBusy] = useState(false);
  const [repoSummary, setRepoSummary] = useState<Record<string, unknown> | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;
    void (async () => {
      const response = await authFetch(`/api/v1/projects/${projectId}/repo`);
      if (response.ok) {
        const data = (await response.json()) as { summary?: Record<string, unknown> };
        if (data.summary) setRepoSummary({ repoFullName: "", ...data.summary });
      }
    })();
  }, [projectId]);

  const openRepoPicker = async () => {
    setRepoPickerOpen(true);
    setRepoBusy(true);
    setRepoError(null);
    try {
      const response = await authFetch("/api/v1/gitea/repos");
      if (!response.ok) throw new Error(`Gitea ${response.status}`);
      setRepos((await response.json()) as GiteaRepoSummary[]);
    } catch (error) {
      setRepoError(error instanceof Error ? error.message : String(error));
    } finally {
      setRepoBusy(false);
    }
  };

  const linkRepo = async (fullName: string) => {
    if (!projectId) return;
    setRepoBusy(true);
    setRepoError(null);
    try {
      const response = await authFetch(`/api/v1/projects/${projectId}/repo`, {
        method: "POST",
        body: JSON.stringify({ fullName }),
      });
      if (!response.ok) throw new Error(`关联失败 ${response.status}`);
      const data = (await response.json()) as { summary: Record<string, unknown> };
      setRepoSummary({ repoFullName: fullName, ...data.summary });
      setRepoPickerOpen(false);
    } catch (error) {
      setRepoError(error instanceof Error ? error.message : String(error));
    } finally {
      setRepoBusy(false);
    }
  };

  useEffect(() => {
    setPanelTab(mode === "session" ? "plan" : "setup");
  }, [mode]);

  return (
    <div className={`project-main ${collapsed ? "panel-collapsed" : ""} ${mode === "session" ? "session-mode" : ""}`}>
      <div className="chat-column">
        <div className="project-title">
          <span className="project-glyph large">◈</span>
          <h1>{projectName}</h1>
          <span className="muted">No tests yet</span>
        </div>

        {mode === "new" ? (
          <>
            <Composer
              placeholder="Ask the agent to test something, like the checkout flow"
              value={value}
              onChange={setValue}
              onSend={() => {
                if (value.trim()) onSend(value.trim());
              }}
            />
            <SuggestedCards />
          </>
        ) : (
          <>
            {session ? <SessionTranscript session={session} /> : <RealTranscript events={events} />}
            <div className="composer-disabled-wrap">
              <Composer
                placeholder={session ? "Answer the card above the box first" : "Ask the agent to continue…"}
                disabled={Boolean(session)}
                value={value}
                onChange={setValue}
                onSend={() => {
                  if (value.trim()) {
                    onSend(value.trim());
                    setValue("");
                  }
                }}
              />
            </div>
          </>
        )}
      </div>

      <div className="workspace-panel">
        <div className="panel-topbar">
          <div className="panel-tabs">
            <button className={`panel-tab ${panelTab === "setup" ? "active" : ""}`} onClick={() => setPanelTab("setup")}>⊞ Setup</button>
            <button className={`panel-tab ${panelTab === "exploration" ? "active" : ""}`} onClick={() => setPanelTab("exploration")}>◎ Exploration</button>
            <button className={`panel-tab ${panelTab === "plan" ? "active" : ""}`} onClick={() => setPanelTab("plan")}>
              ⌁ Plan {plan.length > 0 && <span className="tab-count">+{plan.reduce((n, g) => n + g.cases.length, 0)}</span>}
            </button>
            <button className="panel-tab add-tab"><Plus size={14} /></button>
          </div>
          <div className="panel-tools">
            <button className="icon-button ghost" title="Expand panel">
              {collapsed ? <PanelRightOpen size={16} /> : <PanelRightClose size={16} />}
            </button>
            <button className="icon-button ghost" onClick={() => setCollapsed((v) => !v)} title="Toggle panel">
              {collapsed ? <PanelRightOpen size={16} /> : <PanelRightClose size={16} />}
            </button>
          </div>
        </div>

        {panelTab === "setup" && (
          <SetupPanel projectName={projectName} repoSummary={repoSummary} onAddCode={() => void openRepoPicker()} />
        )}
        {panelTab === "exploration" && (
          <div className="panel-body empty-panel">No exploration yet. Ask the agent to learn the app.</div>
        )}
        {panelTab === "plan" && <PlanPanel plan={plan} />}
      </div>

      {repoPickerOpen && (
        <div className="modal-backdrop" onClick={() => setRepoPickerOpen(false)}>
          <div className="repo-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <strong>Add code from Gitea</strong>
              <button className="icon-button" onClick={() => setRepoPickerOpen(false)}>
                <X size={16} />
              </button>
            </div>
            {repoBusy && <div className="modal-empty">Loading repositories…</div>}
            {repoError && <div className="modal-error">{repoError}</div>}
            {!repoBusy && !repoError && (
              <div className="repo-list">
                {repos.map((repo) => (
                  <button key={repo.fullName} className="repo-option" onClick={() => void linkRepo(repo.fullName)}>
                    <span className="repo-name">{repo.fullName}</span>
                    <span className="repo-meta">{repo.defaultBranch}{repo.private ? " · private" : ""}</span>
                  </button>
                ))}
                {!repos.length && <div className="modal-empty">No repositories found.</div>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
