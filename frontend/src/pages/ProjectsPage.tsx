import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Filter,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Settings,
  Share2,
} from "lucide-react";
import type { ProjectRow } from "../data/mock";

interface ProjectsPageProps {
  projects: ProjectRow[];
  onOpen: (id: string) => void;
  onNew: () => void;
  onAction?: (id: string, action: "openNewTab" | "manage" | "share" | "runAll") => void;
}

function ResultBadge({ value }: { value: string }) {
  if (value === "草稿") return <span className="badge badge-muted">草稿</span>;
  if (value === "未运行") return <span className="badge badge-outline">未运行</span>;
  const passed = value.match(/(\d+)\s+passed/);
  const failed = value.match(/(\d+)\s+failed/);
  if (passed || failed) {
    return (
      <span className="result-badges">
        {passed && <span className="badge badge-pass">✓ {passed[1]}</span>}
        {failed && <span className="badge badge-fail">✕ {failed[1]}</span>}
      </span>
    );
  }
  return <span className="badge badge-muted">{value}</span>;
}

export function ProjectsPage({ projects, onOpen, onNew, onAction }: ProjectsPageProps) {
  const [menuId, setMenuId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"all" | "web" | "cli" | "mcp">("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "前端" | "后端">("all");
  const [creatorFilter, setCreatorFilter] = useState("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortDesc, setSortDesc] = useState(true);
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase();
    const rows = projects.filter((project) => {
      if (text && !project.name.toLowerCase().includes(text)) return false;
      if (typeFilter !== "all" && project.type !== typeFilter) return false;
      if (creatorFilter !== "all" && project.creator !== creatorFilter) return false;
      if (tab === "web") return project.source === "Web 端";
      if (tab === "cli") return project.source === "CLI";
      if (tab === "mcp") return project.source === "MCP";
      return true;
    });
    return [...rows].sort((a, b) => {
      const left = a.createdAtIso ?? a.createdAt;
      const right = b.createdAtIso ?? b.createdAt;
      return sortDesc ? right.localeCompare(left) : left.localeCompare(right);
    });
  }, [projects, query, tab, typeFilter, creatorFilter, sortDesc]);

  const creators = useMemo(
    () => [...new Set(projects.map((project) => project.creator))].filter(Boolean),
    [projects],
  );

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(safePage * pageSize, safePage * pageSize + pageSize);

  useEffect(() => {
    if (!menuId) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && !target.closest(".row-menu-wrap")) setMenuId(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuId(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuId]);

  return (
    <div className="projects-main">
      <div className="breadcrumb">所有项目</div>
      <div className="page-heading">
        <div>
          <h1>所有项目</h1>
          <p>查看工作区的全部项目及其最新结果。</p>
        </div>
      </div>

      <div className="toolbar">
        <div className="search-box">
          <Search size={15} />
          <input
            placeholder="搜索"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
          />
        </div>
        <div className="row-menu-wrap">
          <button
            className="toolbar-button"
            title="筛选"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((open) => !open)}
          >
            <Filter size={15} />
          </button>
          {filterOpen && (
            <div className="row-menu" role="menu">
              <div className="project-menu-label">类型</div>
              {[
                { key: "all", label: "全部类型" },
                { key: "前端", label: "前端" },
                { key: "后端", label: "后端" },
              ].map((item) => (
                <button
                  key={item.key}
                  role="menuitemradio"
                  aria-checked={typeFilter === item.key}
                  className={typeFilter === item.key ? "active" : ""}
                  onClick={() => {
                    setTypeFilter(item.key as typeof typeFilter);
                    setPage(0);
                  }}
                >
                  {item.label}
                </button>
              ))}
              <div className="project-menu-label">创建者</div>
              <button
                role="menuitemradio"
                aria-checked={creatorFilter === "all"}
                className={creatorFilter === "all" ? "active" : ""}
                onClick={() => {
                  setCreatorFilter("all");
                  setPage(0);
                }}
              >
                全部创建者
              </button>
              {creators.map((creator) => (
                <button
                  key={creator}
                  role="menuitemradio"
                  aria-checked={creatorFilter === creator}
                  className={creatorFilter === creator ? "active" : ""}
                  onClick={() => {
                    setCreatorFilter(creator);
                    setPage(0);
                  }}
                >
                  {creator}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          className="toolbar-button"
          title="排序"
          onClick={() => setSortDesc((value) => !value)}
        >
          <span className="sort-icon">{sortDesc ? "⇅" : "⇵"}</span>
        </button>
        <div className="toolbar-spacer" />
        <button className="primary-button" onClick={onNew}>
          <Plus size={16} />
          新建项目
        </button>
      </div>

      <div className="tabs">
        {[
          { key: "all", label: "全部" },
          { key: "web", label: "Web 端" },
          { key: "cli", label: "CLI" },
          { key: "mcp", label: "MCP" },
        ].map((item) => (
          <button
            key={item.key}
            className={`tab ${tab === item.key ? "active" : ""}`}
            onClick={() => {
              setTab(item.key as "all" | "web" | "cli" | "mcp");
              setPage(0);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="projects-table-wrap">
        <table className="projects-table">
          <thead>
            <tr>
              <th>项目名称</th>
              <th>最新结果</th>
              <th>最近活动</th>
              <th>创建时间 <span className="sort-arrow">{sortDesc ? "↓" : "↑"}</span></th>
              <th>来源</th>
              <th>类型</th>
              <th>创建者</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map((project) => (
              <tr key={project.id} data-project-id={project.id}>
                <td>
                  <button className="project-name" onClick={() => onOpen(project.id)}>
                    <span className="project-glyph">◈</span>
                    <span className="project-name-text">{project.name}</span>
                    {project.status === "draft" && <span className="badge badge-muted">草稿</span>}
                  </button>
                </td>
                <td><ResultBadge value={project.latestResults} /></td>
                <td>{project.lastActivity}</td>
                <td>{project.createdAt}</td>
                <td><span className="soft-badge">{project.source}</span></td>
                <td>
                  {project.type !== "—" ? (
                    <span className="type-badge"><span className="type-arrow">↗</span>{project.type}</span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  <span className="avatar small">{project.creator.slice(0, 2).toUpperCase()}</span>
                </td>
                <td>
                  <div className="row-menu-wrap">
                    <button
                      className="row-more"
                      aria-expanded={menuId === project.id}
                      onClick={() => setMenuId((current) => (current === project.id ? null : project.id))}
                    >
                      <MoreHorizontal size={16} />
                    </button>
                    {menuId === project.id && (
                      <div className="row-menu" role="menu">
                        <button
                          role="menuitem"
                          onClick={() => {
                            setMenuId(null);
                            onAction?.(project.id, "openNewTab");
                          }}
                        >
                          <ExternalLink size={14} /> 在新标签页打开
                        </button>
                        <button
                          role="menuitem"
                          onClick={() => {
                            setMenuId(null);
                            onAction?.(project.id, "manage");
                            onOpen(project.id);
                          }}
                        >
                          <Settings size={14} /> 管理项目
                        </button>
                        <button
                          role="menuitem"
                          onClick={() => {
                            setMenuId(null);
                            onAction?.(project.id, "share");
                          }}
                        >
                          <Share2 size={14} /> 分享
                        </button>
                        <button
                          role="menuitem"
                          onClick={() => {
                            setMenuId(null);
                            onAction?.(project.id, "runAll");
                          }}
                        >
                          <Play size={14} /> 运行全部测试
                        </button>
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {!visible.length && (
              <tr>
                <td colSpan={8} className="muted">没有匹配的项目。</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="table-footer">
        <select
          className="rows-select"
          value={pageSize}
          onChange={(event) => {
            setPageSize(Number(event.target.value));
            setPage(0);
          }}
        >
          <option value={25}>25 行</option>
          <option value={50}>50 行</option>
        </select>
        <div className="pagination">
          <button disabled={safePage === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>
            <ChevronLeft size={14} /> 上一页
          </button>
          <button className="page-number active">{safePage + 1}</button>
          <button
            disabled={safePage >= pageCount - 1}
            onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}
          >
            下一页 <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
