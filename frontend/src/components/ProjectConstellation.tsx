import { useEffect, useRef, useState } from "react";
import type { DashboardProject } from "../dashboard-types";
import { OrchardScene } from "./orchard/scene.js";

export type ThemeMode = "light" | "dark";

interface ProjectConstellationProps {
  projects: DashboardProject[];
  selectedId: string | null;
  theme: ThemeMode;
  onSelect: (projectId: string) => void;
}

function projectSnapshot(projects: DashboardProject[]): string {
  return projects
    .map((project) =>
      [
        project.id,
        project.name,
        project.active ? "1" : "0",
        project.activityState,
        project.activeReasons.join(","),
        project.activeSessionCount ?? "",
        project.activeExecution?.id ?? "",
        project.caseCount,
        project.latestRun?.id ?? "",
        project.latestRun?.progress.passed ?? "",
        project.latestRun?.progress.failed ?? "",
        project.latestRun?.progress.total ?? "",
      ].join(":"),
    )
    .join("|");
}

function statusReason(project: DashboardProject): string {
  const reasons = Array.isArray(project.activeReasons) ? project.activeReasons : [];
  const hasExecution = reasons.includes("execution") || Boolean(project.activeExecution);
  const hasSession = reasons.includes("session") || Number(project.activeSessionCount || 0) > 0;
  if (hasExecution && hasSession) return "运行测试 + 对话中";
  if (hasExecution) return "运行测试";
  if (hasSession) return "对话中";
  if (project.activityState === "recent") return "24h 活跃";
  return "空闲";
}

function renderTip(
  tip: HTMLDivElement | null,
  wrap: HTMLDivElement | null,
  projectId: string | null,
  point: { clientX: number; clientY: number } | null,
  projects: DashboardProject[],
) {
  if (!tip || !wrap) return;
  if (!projectId || !point) {
    tip.classList.remove("show");
    return;
  }
  const project = projects.find((item) => item.id === projectId);
  if (!project) {
    tip.classList.remove("show");
    return;
  }
  const meta = [statusReason(project)];
  if (project.caseCount) meta.push(`${project.caseCount} 用例`);
  const latest = project.latestRun?.progress;
  if (latest && latest.total > 0) meta.push(`最近通过 ${latest.passed} · 失败 ${latest.failed}`);
  tip.replaceChildren();
  const strong = document.createElement("strong");
  strong.textContent = project.name;
  const small = document.createElement("small");
  small.textContent = meta.join(" · ");
  tip.append(strong, small);
  const rect = wrap.getBoundingClientRect();
  const left = Math.min(rect.width - 230, Math.max(8, point.clientX - rect.left + 14));
  const top = Math.min(rect.height - 72, Math.max(8, point.clientY - rect.top + 14));
  tip.style.left = `${Math.max(8, left)}px`;
  tip.style.top = `${Math.max(8, top)}px`;
  tip.classList.add("show");
}

export function ProjectConstellation({
  projects,
  selectedId,
  theme,
  onSelect,
}: ProjectConstellationProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<OrchardScene | null>(null);
  const projectsRef = useRef(projects);
  const selectedRef = useRef(selectedId);
  const themeRef = useRef(theme);
  const onSelectRef = useRef(onSelect);
  const lastSnapshotRef = useRef("");
  const [failed, setFailed] = useState(false);

  projectsRef.current = projects;
  selectedRef.current = selectedId;
  themeRef.current = theme;
  onSelectRef.current = onSelect;

  useEffect(() => {
    const wrap = wrapRef.current;
    const tip = tipRef.current;
    if (!wrap) return;
    let instance: OrchardScene | null = null;
    try {
      instance = new OrchardScene({
        container: wrap,
        projects: projectsRef.current,
        theme: themeRef.current,
        selectedId: selectedRef.current,
        onSelect: (id) => onSelectRef.current(id),
        onHover: (id, point) => renderTip(tipRef.current, wrapRef.current, id, point, projectsRef.current),
      });
      instanceRef.current = instance;
      lastSnapshotRef.current = projectSnapshot(projectsRef.current);
    } catch (error) {
      console.warn("[dashboard] orchard scene unavailable", error);
      setFailed(true);
      return;
    }
    return () => {
      instanceRef.current = null;
      instance?.dispose();
    };
  }, []);

  const sceneSnapshot = projectSnapshot(projects);
  useEffect(() => {
    if (lastSnapshotRef.current === sceneSnapshot) return;
    lastSnapshotRef.current = sceneSnapshot;
    instanceRef.current?.update(projects, selectedRef.current);
  }, [sceneSnapshot, projects]);

  useEffect(() => {
    instanceRef.current?.setSelected(selectedId);
  }, [selectedId]);

  useEffect(() => {
    instanceRef.current?.setTheme(theme);
  }, [theme]);

  return (
    <div className="dash-scene-canvas-wrap" ref={wrapRef}>
      {failed ? (
        <div className="dash-scene-fallback" aria-hidden="true">
          <div className="dash-scene-orb" />
        </div>
      ) : null}
      <div ref={tipRef} className="dash-scene-tip" />
    </div>
  );
}
