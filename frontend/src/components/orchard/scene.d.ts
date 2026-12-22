import type { DashboardProject } from "../../dashboard-types";

export interface OrchardHoverPoint {
  clientX: number;
  clientY: number;
}

export interface OrchardSceneOptions {
  container: HTMLElement;
  projects: DashboardProject[];
  theme: "light" | "dark";
  selectedId: string | null;
  onSelect?: (projectId: string) => void;
  onHover?: (projectId: string | null, point: OrchardHoverPoint | null) => void;
}

export declare class OrchardScene {
  constructor(options: OrchardSceneOptions);
  update(projects: DashboardProject[], selectedId: string | null): void;
  setSelected(projectId: string | null): void;
  setTheme(theme: "light" | "dark"): void;
  dispose(): void;
}
