import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowDownWideNarrow,
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  MoreHorizontal,
  Sparkles,
} from "lucide-react";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";

interface ActivityItem {
  id: string;
  kind: "project" | "run" | "session";
  title: string;
  detail?: string;
  at: string;
}

const RELEASES = [
  {
    tag: "新版本",
    title: "实时运行地图与集成",
    body: "在一次运行里看每条测试走过的页面，并把 Gitea 等集成一次性接入工作区。",
    date: "2026 年 12 月 8 日",
  },
  {
    tag: "新版本",
    title: "团队工作区与 AI 对话",
    body: "按角色共享项目，邀请 Viewer 免费查看，并用对话让 Agent 解释任何结果。",
    date: "2026 年 7 月 28 日",
  },
  {
    tag: "新产品",
    title: "开源 CLI",
    body: "一行命令把测试能力装进编码 Agent，让它在终端里验证自己的工作。",
    date: "2026 年 6 月 11 日",
  },
  {
    tag: "新功能",
    title: "记忆偏好",
    body: "让 Agent 记住每个项目的偏好，并把你的反馈用到后续运行里。",
    date: "2026 年 6 月 8 日",
  },
];

const GUIDE_HIDDEN_KEY = "reintest:guideHidden";

function readGuideHidden(): boolean {
  try {
    return localStorage.getItem(GUIDE_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

const HERO_ROWS = [
  { label: "首页加载", pass: true },
  { label: "登录流程", pass: true },
  { label: "搜索功能", pass: false },
  { label: "结算页", pass: true },
];

function formatLatestResults(value: string): string {
  const passed = value.match(/(\d+)\s+passed/);
  const failed = value.match(/(\d+)\s+failed/);
  if (!passed && !failed) return value;
  return [passed ? `${passed[1]} 通过` : "", failed ? `${failed[1]} 失败` : ""]
    .filter(Boolean)
    .join(" · ");
}

function HeroReportArt() {
  return (
    <svg
      viewBox="0 0 228 118"
      aria-hidden="true"
      focusable="false"
      style={{ width: "100%", height: "auto", display: "block" }}
    >
      <defs>
        <linearGradient id="hero-spark" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--blue)" />
          <stop offset="100%" stopColor="var(--green)" />
        </linearGradient>
      </defs>
      <rect
        x="0.5"
        y="0.5"
        width="227"
        height="117"
        rx="9"
        fill="var(--card)"
        stroke="var(--border)"
      />
      <path
        d="M0.5 9.5A9 9 0 0 1 9.5 0.5h209a9 9 0 0 1 9 9v10H0.5Z"
        fill="var(--surface-2)"
      />
      <line x1="0.5" y1="19.5" x2="227.5" y2="19.5" stroke="var(--border)" />
      <circle cx="12" cy="10" r="2.4" fill="#f87171" />
      <circle cx="20" cy="10" r="2.4" fill="#fbbf24" />
      <circle cx="28" cy="10" r="2.4" fill="#34d399" />
      <rect
        x="38"
        y="5.5"
        width="80"
        height="9"
        rx="4.5"
        fill="var(--card)"
        stroke="var(--border-weak)"
      />
      <rect
        x="44"
        y="8.4"
        width="46"
        height="3.2"
        rx="1.6"
        fill="var(--muted-2)"
        opacity="0.5"
      />
      <text x="12" y="34" fontSize="7" fontWeight="600" fill="var(--text)">
        首页回归
      </text>
      <text x="12" y="42" fontSize="5" fill="var(--muted)">
        12 通过 · 2 失败
      </text>
      {HERO_ROWS.map((row, index) => {
        const y = 53 + index * 14;
        const color = row.pass ? "var(--green)" : "var(--red)";
        return (
          <g key={row.label}>
            <circle cx="13" cy={y - 2} r="2.1" fill={color} />
            <text x="20" y={y} fontSize="5.6" fill="var(--text)">
              {row.label}
            </text>
            <rect
              x="98"
              y={y - 7}
              width="30"
              height="9"
              rx="4.5"
              fill={row.pass ? "var(--green-weak)" : "var(--red-weak)"}
            />
            <text
              x="113"
              y={y - 0.6}
              fontSize="4.6"
              textAnchor="middle"
              fontWeight="600"
              fill={color}
            >
              {row.pass ? "通过" : "失败"}
            </text>
          </g>
        );
      })}
      <rect
        x="142"
        y="47"
        width="74"
        height="58"
        rx="6"
        fill="var(--surface-2)"
        stroke="var(--border-weak)"
      />
      <text x="148" y="56" fontSize="4.8" fill="var(--muted)">
        最近 7 天通过率
      </text>
      <polyline
        points="148,96 156,86 164,90 172,76 180,80 188,67 196,71 204,60"
        fill="none"
        stroke="url(#hero-spark)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="204" cy="60" r="2" fill="var(--green)" />
      <text x="148" y="100" fontSize="6" fontWeight="600" fill="var(--green)">
        92%
      </text>
    </svg>
  );
}

export function HomePage() {
  const data = useAppData();
  const navigate = useNavigate();
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [listCount, setListCount] = useState<number | null>(null);
  const [scheduleCount, setScheduleCount] = useState<number | null>(null);
  const [teamCount, setTeamCount] = useState(0);
  const [usage, setUsage] = useState<{ runs: number; repos: number } | null>(null);
  const [sortKey, setSortKey] = useState<"activity" | "created" | "name" | "type">("activity");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [sortOpen, setSortOpen] = useState(false);
  const [guideMenuOpen, setGuideMenuOpen] = useState(false);
  const [guideHidden, setGuideHidden] = useState(readGuideHidden);
  const updatesRef = useRef<HTMLDivElement | null>(null);
  const [updatesStart, setUpdatesStart] = useState(true);
  const [updatesEnd, setUpdatesEnd] = useState(false);
  const workspaceId = data.activeWorkspaceId;

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    void (async () => {
      const response = await authFetch(
        `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/activity`,
      );
      if (!response.ok || cancelled) return;
      const body = (await response.json()) as { items: ActivityItem[] };
      setActivity(body.items ?? []);
    })();
    void (async () => {
      const [listResponse, scheduleResponse, memberResponse] = await Promise.all([
        authFetch(`/api/v1/test-lists?workspaceId=${encodeURIComponent(workspaceId)}`),
        authFetch(`/api/v1/schedules?workspaceId=${encodeURIComponent(workspaceId)}`),
        authFetch(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`),
      ]);
      void (async () => {
        const usageResponse = await authFetch(
          `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/usage`,
        );
        if (!usageResponse.ok || cancelled) return;
        const body = (await usageResponse.json()) as {
          runs?: number;
          repos?: number;
        };
        setUsage({ runs: body.runs ?? 0, repos: body.repos ?? 0 });
      })();
      if (cancelled) return;
      if (listResponse.ok) {
        setListCount(((await listResponse.json()) as unknown[]).length);
      }
      if (scheduleResponse.ok) {
        setScheduleCount(((await scheduleResponse.json()) as unknown[]).length);
      }
      if (memberResponse.ok) {
        setTeamCount(((await memberResponse.json()) as unknown[]).length);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    if (!sortOpen && !guideMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && !target.closest(".row-menu-wrap")) {
        setSortOpen(false);
        setGuideMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [sortOpen, guideMenuOpen]);

  const updateScrollState = () => {
    const el = updatesRef.current;
    if (!el) return;
    setUpdatesStart(el.scrollLeft <= 2);
    setUpdatesEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
  };

  useEffect(() => {
    updateScrollState();
    window.addEventListener("resize", updateScrollState);
    return () => window.removeEventListener("resize", updateScrollState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scrollUpdates = (direction: -1 | 1) => {
    updatesRef.current?.scrollBy({ left: direction * 260, behavior: "smooth" });
  };

  const toggleGuideHidden = () => {
    setGuideMenuOpen(false);
    const next = !guideHidden;
    setGuideHidden(next);
    try {
      localStorage.setItem(GUIDE_HIDDEN_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
    window.dispatchEvent(
      new CustomEvent("reintest:guide-visibility", { detail: { hidden: next } }),
    );
  };

  const hasProject = data.projectRows.length > 0;
  const hasRun = usage ? usage.runs > 0 : activity.some((item) => item.kind === "run");
  const hasRepo = usage ? usage.repos > 0 : false;
  const tasks = [
    {
      title: "创建你的第一个项目",
      body: "把要测的地址交给 Agent，它会给出可审阅的测试计划。",
      action: "新建项目",
      done: hasProject,
      run: () => navigate("/projects/new"),
    },
    {
      title: "运行第一次测试",
      body: "计划确认后，Agent 会在真实浏览器里逐条执行，并保留截图与步骤。",
      action: "查看测试运行",
      done: hasRun,
      run: () => navigate("/projects"),
    },
    {
      title: "关联代码仓",
      body: "关联 Gitea 仓库后，Agent 会读代码来写更准的用例。",
      action: "添加代码",
      done: hasRepo,
      run: () => navigate("/projects/new"),
    },
    {
      title: "邀请团队成员",
      body: "成员能看到运行结果，也能把失败交给自己的编码 Agent 处理。",
      action: "查看成员",
      done: teamCount > 1,
      run: () => navigate("/settings?tab=members"),
    },
  ];
  const completed = tasks.filter((task) => task.done).length;
  const nextTask = tasks.find((task) => !task.done);

  const sortedRows = [...data.projectRows].sort((a, b) => {
    const value = (row: (typeof data.projectRows)[number]) => {
      if (sortKey === "name") return row.name.toLowerCase();
      if (sortKey === "type") return row.type.toLowerCase();
      if (sortKey === "created") return row.createdAtIso ?? row.createdAt;
      return row.lastActivityIso ?? row.createdAtIso ?? row.createdAt;
    };
    const left = value(a);
    const right = value(b);
    return sortDir === "asc" ? left.localeCompare(right) : right.localeCompare(left);
  });
  const recent = sortedRows.slice(0, 5);

  return (
    <div className="projects-main home-main">
      <div className="breadcrumb">
        首页 <span className="home-version">v4.0</span>
      </div>

      <section className="home-hero">
        <div className="home-hero-text">
          <h1>欢迎使用 Reintest</h1>
          <p>
            面向每次交付的 Agent 测试。Agent 负责规划用例、在真实浏览器里运行，
            并告诉你到底哪里坏了。
          </p>
          <div className="home-hero-actions">
            <button className="primary-button" onClick={() => navigate("/projects")}>
              查看项目
            </button>
            <button className="secondary-button" onClick={() => navigate("/get-started")}>
              <BookOpen size={14} /> 开始使用
            </button>
          </div>
        </div>
        <div className="home-hero-art" aria-hidden="true">
          <HeroReportArt />
        </div>
      </section>

      <section className="home-card">
        <div className="home-card-head">
          <strong>开始使用</strong>
          <div className="home-card-actions">
            <div className="row-menu-wrap">
              <button
                className="text-button"
                aria-expanded={guideMenuOpen}
                onClick={() => {
                  setSortOpen(false);
                  setGuideMenuOpen((open) => !open);
                }}
              >
                <MoreHorizontal size={13} /> 选项
              </button>
              {guideMenuOpen && (
                <div className="row-menu sort-menu" role="menu">
                  <button
                    role="menuitem"
                    onClick={() => {
                      setGuideMenuOpen(false);
                      window.open("/docs/index.html", "_blank", "noopener");
                    }}
                  >
                    <BookOpen size={14} /> 查看文档
                  </button>
                  <button role="menuitem" onClick={toggleGuideHidden}>
                    {guideHidden ? <Eye size={14} /> : <EyeOff size={14} />}
                    {guideHidden ? "显示新手清单" : "隐藏新手清单"}
                  </button>
                </div>
              )}
            </div>
            <button className="text-button" onClick={() => navigate("/get-started")}>
              查看全部
            </button>
          </div>
        </div>
        {!guideHidden && (
          <>
            <div className="home-progress">
              <strong>{completed}</strong>
              <span>/</span>
              <strong>4</strong>
              <span>项已完成</span>
            </div>
            <div className="home-progress-bar" aria-hidden="true">
              <span style={{ width: `${Math.round((completed / 4) * 100)}%` }} />
            </div>
            <div className="home-task">
              <div>
                <strong>{nextTask ? nextTask.title : "全部完成了"}</strong>
                <span>
                  {nextTask
                    ? nextTask.body
                    : "四件一次性的事情都做完了，接下来让 Agent 持续帮你盯回归。"}
                </span>
              </div>
              {nextTask ? (
                <button className="secondary-button" onClick={nextTask.run}>
                  {nextTask.action}
                </button>
              ) : (
                <button className="secondary-button" onClick={() => navigate("/projects/new")}>
                  新建项目
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <section className="home-card">
        <div className="home-card-head">
          <strong>最近项目</strong>
          <div className="home-card-actions">
            <div className="row-menu-wrap">
              <button
                className="text-button"
                aria-expanded={sortOpen}
                onClick={() => {
                  setGuideMenuOpen(false);
                  setSortOpen((open) => !open);
                }}
              >
                <ArrowDownWideNarrow size={13} /> 排序
              </button>
              {sortOpen && (
                <div className="row-menu sort-menu" role="menu">
                  <div className="project-menu-label">排序方式</div>
                  {[
                    { key: "activity", label: "最近活动" },
                    { key: "created", label: "创建时间" },
                    { key: "name", label: "项目名称" },
                    { key: "type", label: "类型" },
                  ].map((item) => (
                    <button
                      key={item.key}
                      role="menuitemradio"
                      aria-checked={sortKey === item.key}
                      className={sortKey === item.key ? "active" : ""}
                      onClick={() => {
                        setSortKey(item.key as typeof sortKey);
                        setSortOpen(false);
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                  <div className="project-menu-label">顺序</div>
                  <button
                    role="menuitemradio"
                    aria-checked={sortDir === "asc"}
                    className={sortDir === "asc" ? "active" : ""}
                    onClick={() => {
                      setSortDir("asc");
                      setSortOpen(false);
                    }}
                  >
                    升序
                  </button>
                  <button
                    role="menuitemradio"
                    aria-checked={sortDir === "desc"}
                    className={sortDir === "desc" ? "active" : ""}
                    onClick={() => {
                      setSortDir("desc");
                      setSortOpen(false);
                    }}
                  >
                    降序
                  </button>
                </div>
              )}
            </div>
            <button className="text-button" onClick={() => navigate("/projects")}>
              查看全部
            </button>
          </div>
        </div>
        <table className="home-table">
          <thead>
            <tr>
              <th>项目名称</th>
              <th>最新结果</th>
              <th>最近活动</th>
              <th>类型</th>
            </tr>
          </thead>
          <tbody>
            {recent.map((row) => (
              <tr key={row.id}>
                <td>
                  <button className="project-name" onClick={() => navigate(`/projects/${row.id}`)}>
                    <span className="project-glyph">◈</span>
                    {row.name}
                  </button>
                </td>
                <td><span className="badge badge-outline">{formatLatestResults(row.latestResults)}</span></td>
                <td>{row.lastActivity}</td>
                <td>{row.type}</td>
              </tr>
            ))}
            {!recent.length && (
              <tr>
                <td colSpan={4} className="muted">还没有项目。</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section className="home-card">
        <div className="home-card-head">
          <strong>我的测试列表</strong>
          <button className="text-button" onClick={() => navigate("/test-lists")}>
            查看全部
          </button>
        </div>
        <p className="muted">
          {listCount
            ? `${listCount} 个测试列表，可以把多个项目的用例攒在一起跑。`
            : "还没有测试列表。测试列表可以把多个项目的用例攒在一起跑。"}
        </p>
      </section>

      <section className="home-card">
        <div className="home-card-head">
          <strong>最近排期</strong>
          <button className="text-button" onClick={() => navigate("/test-schedules")}>
            查看全部
          </button>
        </div>
        <p className="muted">
          {scheduleCount
            ? `${scheduleCount} 个排期在自动运行测试。`
            : "让测试按小时、每天或你自定义的节奏自动运行。回归会在下一次运行里自己冒出来。"}
        </p>
      </section>

      <section className="home-card">
        <div className="home-card-head">
          <strong>最近更新</strong>
          <div className="home-card-actions">
            <span className="home-updates-scroll">
              <Sparkles size={13} /> 滚动查看
            </span>
            <button
              className="icon-button bordered"
              title="向左滚动"
              aria-label="向左滚动"
              disabled={updatesStart}
              style={{ opacity: updatesStart ? 0.4 : 1 }}
              onClick={() => scrollUpdates(-1)}
            >
              <ChevronLeft size={15} />
            </button>
            <button
              className="icon-button bordered"
              title="向右滚动"
              aria-label="向右滚动"
              disabled={updatesEnd}
              style={{ opacity: updatesEnd ? 0.4 : 1 }}
              onClick={() => scrollUpdates(1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
        <div className="home-updates" ref={updatesRef} onScroll={updateScrollState}>
          {RELEASES.map((item) => (
            <article className="home-update" key={item.title}>
              <span className="badge badge-outline">{item.tag}</span>
              <strong>{item.title}</strong>
              <p>{item.body}</p>
              <span className="home-update-date">{item.date}</span>
            </article>
          ))}
        </div>
      </section>

      <div className="home-footer-link">
        <button className="text-button" onClick={() => navigate("/activity")}>
          工作区动态 <ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
}
