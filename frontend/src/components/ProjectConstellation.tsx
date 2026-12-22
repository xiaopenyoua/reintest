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

type LoadPhase = "loading" | "revealing" | "ready";

const STAR_PATH = "M0 -6 L1.8 -1.8 L6 0 L1.8 1.8 L0 6 L-1.8 1.8 L-6 0 L-1.8 -1.8 Z";

function OrchardLoading({ theme, leaving }: { theme: ThemeMode; leaving: boolean }) {
  return (
    <div
      className={`orchard-loading ${theme === "dark" ? "is-dark" : ""} ${leaving ? "is-leaving" : ""}`}
      aria-hidden="true"
    >
      <svg className="orchard-loading-art" viewBox="0 0 320 170" aria-hidden="true">
        <ellipse className="ol-plate" cx="160" cy="92" rx="142" ry="62" />
        <ellipse className="ol-orbit ol-orbit-a" cx="160" cy="92" rx="142" ry="62" />
        <ellipse className="ol-orbit" cx="160" cy="92" rx="108" ry="46" />
        <path className="ol-path" d="M112 144 C136 132 128 108 150 100 C174 90 190 108 210 100" />
        <g className="ol-barn">
          <rect className="ol-wall" x="98" y="74" width="54" height="30" rx="2.5" />
          <polygon className="ol-roof" points="94,76 125,52 156,76" />
          <rect className="ol-roof-dark" x="123.5" y="49" width="3" height="15" rx="1" />
          <circle className="ol-gold" cx="125" cy="47.5" r="2.4" />
          <rect className="ol-roof-light" x="113" y="79" width="24" height="24" rx="2" />
          <path className="ol-brace" d="M115 81 L135 101 M135 81 L115 101" />
          <path className="ol-star ol-twinkle" d={STAR_PATH} transform="translate(125 90) scale(0.95)" />
        </g>
        <g className="ol-mill">
          <polygon className="ol-wall" points="187,106 194,68 210,68 217,106" />
          <rect className="ol-roof-dark" x="191" y="105" width="22" height="3" rx="1" />
          <polygon className="ol-roof" points="190,69 202,52 214,69" />
          <rect className="ol-roof-dark" x="197" y="84" width="10" height="13" rx="1.5" />
          <g className="ol-sails">
            <line x1="202" y1="55" x2="202" y2="23" className="ol-spar" />
            <line x1="202" y1="55" x2="234" y2="55" className="ol-spar" />
            <line x1="202" y1="55" x2="202" y2="87" className="ol-spar" />
            <line x1="202" y1="55" x2="170" y2="55" className="ol-spar" />
            <rect className="ol-sail ol-sail-a" x="204" y="27" width="9" height="24" rx="1.2" />
            <rect className="ol-sail ol-sail-b" x="206" y="57" width="24" height="9" rx="1.2" />
            <rect className="ol-sail ol-sail-c" x="191" y="59" width="9" height="24" rx="1.2" />
            <rect className="ol-sail ol-sail-d" x="175" y="44" width="24" height="9" rx="1.2" />
          </g>
          <circle className="ol-gold" cx="202" cy="55" r="4.2" />
        </g>
        <path className="ol-fruit ol-fruit-a" d={STAR_PATH} transform="translate(64 58)" />
        <path className="ol-fruit ol-fruit-b" d={STAR_PATH} transform="translate(252 66) scale(0.9)" />
        <path className="ol-fruit ol-fruit-c" d={STAR_PATH} transform="translate(160 32) scale(0.7)" />
        <path className="ol-star ol-twinkle" d={STAR_PATH} transform="translate(72 118) scale(0.6)" />
      </svg>
      <div className="orchard-loading-copy">
        <div className="orchard-loading-title-row">
          <span className="orchard-loading-title">正在铺开星光果园</span>
          <span className="orchard-loading-dots">
            <i />
            <i />
            <i />
          </span>
        </div>
        <span className="orchard-loading-sub">PAPER ORCHARD · 项目星图</span>
      </div>
    </div>
  );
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
  const [phase, setPhase] = useState<LoadPhase>("loading");

  projectsRef.current = projects;
  selectedRef.current = selectedId;
  themeRef.current = theme;
  onSelectRef.current = onSelect;

  useEffect(() => {
    const wrap = wrapRef.current;
    const tip = tipRef.current;
    if (!wrap) return;
    let cancelled = false;
    let instance: OrchardScene | null = null;
    let rafA = 0;
    let rafB = 0;
    let rafC = 0;
    let readyTimer = 0;

    const build = () => {
      if (cancelled) return;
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
        if (!cancelled) {
          setFailed(true);
          setPhase("ready");
        }
        return;
      }
      // wait for the harness to render its first frame before revealing the canvas
      rafC = requestAnimationFrame(() => {
        rafC = requestAnimationFrame(() => {
          if (cancelled) return;
          setPhase("revealing");
          readyTimer = window.setTimeout(() => {
            if (!cancelled) setPhase("ready");
          }, 600);
        });
      });
    };

    // let the paper loading placeholder paint two frames before the synchronous scene build
    rafA = requestAnimationFrame(() => {
      rafB = requestAnimationFrame(build);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafA);
      cancelAnimationFrame(rafB);
      cancelAnimationFrame(rafC);
      window.clearTimeout(readyTimer);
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
    <div
      className="dash-scene-canvas-wrap"
      ref={wrapRef}
      data-phase={phase}
      aria-busy={phase === "loading"}
    >
      {!failed && phase !== "ready" ? (
        <OrchardLoading theme={theme} leaving={phase === "revealing"} />
      ) : null}
      {failed ? (
        <div className="dash-scene-fallback" aria-hidden="true">
          <div className="dash-scene-orb" />
        </div>
      ) : null}
      <div ref={tipRef} className="dash-scene-tip" />
    </div>
  );
}
