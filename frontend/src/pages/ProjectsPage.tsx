import { ChevronLeft, ChevronRight, Filter, Plus, Search } from "lucide-react";
import type { ProjectRow } from "../data/mock";

interface ProjectsPageProps {
  projects: ProjectRow[];
  onOpen: (id: string) => void;
  onNew: () => void;
}

function ResultBadge({ value }: { value: string }) {
  if (value === "Draft") return <span className="badge badge-muted">Draft</span>;
  if (value === "Not Run") return <span className="badge badge-outline">Not Run</span>;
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

export function ProjectsPage({ projects, onOpen, onNew }: ProjectsPageProps) {
  return (
    <div className="projects-main">
      <div className="breadcrumb">All Projects</div>
      <div className="page-heading">
        <div>
          <h1>All Projects</h1>
          <p>Every project in this workspace, with its latest results.</p>
        </div>
      </div>

      <div className="toolbar">
        <div className="search-box">
          <Search size={15} />
          <input placeholder="Search" />
        </div>
        <button className="toolbar-button" title="Filter">
          <Filter size={15} />
        </button>
        <button className="toolbar-button" title="Sort">
          <span className="sort-icon">⇅</span>
        </button>
        <div className="toolbar-spacer" />
        <button className="primary-button" onClick={onNew}>
          <Plus size={16} />
          New Project
        </button>
      </div>

      <div className="tabs">
        <button className="tab active">All</button>
        <button className="tab">Web Portal</button>
        <button className="tab">CLI</button>
        <button className="tab">MCP</button>
      </div>

      <div className="projects-table-wrap">
        <table className="projects-table">
          <thead>
            <tr>
              <th>Project Name</th>
              <th>Latest Results</th>
              <th>Last Activity</th>
              <th>Created At <span className="sort-arrow">↓</span></th>
              <th>Source</th>
              <th>Type</th>
              <th>Creator</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {projects.map((project) => (
              <tr key={project.id}>
                <td>
                  <button className="project-name" onClick={() => onOpen(project.id)}>
                    <span className="project-glyph">◈</span>
                    <span className="project-name-text">{project.name}</span>
                    {project.status === "draft" && <span className="badge badge-muted">Draft</span>}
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
                  <button className="row-more">⋯</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="table-footer">
        <select className="rows-select" defaultValue="25">
          <option>25 Rows</option>
          <option>50 Rows</option>
        </select>
        <div className="pagination">
          <button disabled><ChevronLeft size={14} /> Previous</button>
          <button className="page-number active">1</button>
          <button disabled>Next <ChevronRight size={14} /></button>
        </div>
      </div>
    </div>
  );
}
