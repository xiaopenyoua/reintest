import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { DashboardProject } from "../dashboard-types";

export type ThemeMode = "light" | "dark";

interface ProjectConstellationProps {
  projects: DashboardProject[];
  selectedId: string | null;
  theme: ThemeMode;
  onSelect: (projectId: string) => void;
}

interface NodeData {
  project: DashboardProject;
  coreMesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  glow: THREE.Sprite;
  ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  basePos: THREE.Vector3;
  phase: number;
  scaleBase: number;
  glowBase: number;
  active: boolean;
  selected: boolean;
}

interface FlowData {
  sprite: THREE.Sprite;
  curve: THREE.QuadraticBezierCurve3;
  offset: number;
  speed: number;
  size: number;
}

interface Palette {
  execution: number;
  session: number;
  recent: number;
  idle: number;
  blending: THREE.Blending;
  glowActive: number;
  glowRecent: number;
  glowIdle: number;
  coreOpacityIdle: number;
}

function makeGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.18, "rgba(255,255,255,0.88)");
    grad.addColorStop(0.42, "rgba(255,255,255,0.28)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function hashPhase(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) % 9973;
  return (hash / 9973) * Math.PI * 2;
}

function disposeObject(object: THREE.Object3D): void {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(material)) material.forEach((item) => item.dispose());
    else if (material) material.dispose();
  });
}

class Constellation {
  private readonly canvas: HTMLCanvasElement;
  private readonly container: HTMLElement;
  private readonly tipEl: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly root = new THREE.Group();
  private readonly nodesGroup = new THREE.Group();
  private readonly flowGroup = new THREE.Group();
  private readonly nodes = new Map<string, THREE.Group>();
  private readonly flows: FlowData[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly clock = new THREE.Clock();
  private readonly texture: THREE.CanvasTexture;

  private core!: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshBasicMaterial>;
  private shell!: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshBasicMaterial>;
  private coreGlow!: THREE.Sprite;
  private rings: Array<THREE.LineLoop> = [];
  private stars!: THREE.Points;

  private pickables: Array<THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>> = [];
  private projects: DashboardProject[] = [];
  private selectedId: string | null = null;
  private hoveredId: string | null = null;
  private theme: ThemeMode;
  private pointerX = 0;
  private pointerY = 0;
  private pointerInside = false;
  private rafId = 0;
  private disposed = false;
  private readonly reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  private onSelect: (projectId: string) => void = () => undefined;

  constructor(canvas: HTMLCanvasElement, container: HTMLElement, tipEl: HTMLElement, theme: ThemeMode) {
    this.canvas = canvas;
    this.container = container;
    this.tipEl = tipEl;
    this.theme = theme;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 140);
    this.camera.position.set(0, 1.15, 12.4);
    this.texture = makeGlowTexture();

    this.root.add(this.nodesGroup);
    this.root.add(this.flowGroup);
    this.scene.add(this.root);

    this.buildEnvironment();
    this.applyEnvironmentTheme();
    this.bindEvents();
    this.resize();
    if (!this.reducedMotion) this.rafId = requestAnimationFrame(this.loop);
  }

  setOnSelect(handler: (projectId: string) => void): void {
    this.onSelect = handler;
  }

  private palette(): Palette {
    const dark = this.theme === "dark";
    return {
      execution: dark ? 0x22d3ee : 0x0891b2,
      session: dark ? 0xa78bfa : 0x7c3aed,
      recent: dark ? 0x60a5fa : 0x2563eb,
      idle: dark ? 0x7c8ba3 : 0x94a3b8,
      blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending,
      glowActive: dark ? 0.85 : 0.52,
      glowRecent: dark ? 0.45 : 0.28,
      glowIdle: dark ? 0.24 : 0.16,
      coreOpacityIdle: dark ? 0.68 : 0.78,
    };
  }

  private buildEnvironment(): void {
    this.core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.1, 1),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        wireframe: true,
        transparent: true,
        opacity: 0.22,
      }),
    );
    this.root.add(this.core);

    this.shell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.55, 0),
      new THREE.MeshBasicMaterial({
        color: 0x818cf8,
        wireframe: true,
        transparent: true,
        opacity: 0.1,
      }),
    );
    this.root.add(this.shell);

    this.coreGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.texture,
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.coreGlow.scale.setScalar(5.4);
    this.root.add(this.coreGlow);

    this.rings = [3.15, 4.35, 5.55].map((radius, index) => {
      const points: THREE.Vector3[] = [];
      const segments = 160;
      for (let i = 0; i < segments; i += 1) {
        const angle = (i / segments) * Math.PI * 2;
        points.push(new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius));
      }
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      const line = new THREE.LineLoop(
        geometry,
        new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: index === 0 ? 0.13 : 0.08,
        }),
      );
      line.rotation.x = (index - 1) * 0.08;
      line.rotation.z = (index - 1) * 0.12;
      this.root.add(line);
      return line;
    });

    const starCount = 520;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i += 1) {
      const radius = 9 + Math.random() * 16;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.cos(phi) * 0.7;
      positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.stars = new THREE.Points(
      starGeometry,
      new THREE.PointsMaterial({
        color: 0x93c5fd,
        size: 0.055,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.scene.add(this.stars);
  }

  private applyEnvironmentTheme(): void {
    const dark = this.theme === "dark";
    const blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;

    this.core.material.color.setHex(dark ? 0x38bdf8 : 0x2563eb);
    this.core.material.opacity = dark ? 0.22 : 0.3;
    this.core.material.needsUpdate = true;

    this.shell.material.color.setHex(dark ? 0x818cf8 : 0x7c3aed);
    this.shell.material.opacity = dark ? 0.1 : 0.14;
    this.shell.material.needsUpdate = true;

    this.coreGlow.material.color.setHex(dark ? 0x0ea5e9 : 0x60a5fa);
    this.coreGlow.material.opacity = dark ? 0.32 : 0.2;
    this.coreGlow.material.blending = blending;
    this.coreGlow.material.needsUpdate = true;

    this.rings.forEach((ring, index) => {
      const material = ring.material as THREE.LineBasicMaterial;
      material.color.setHex(dark ? 0x38bdf8 : 0x60a5fa);
      material.opacity = (index === 0 ? 0.13 : 0.08) * (dark ? 1 : 1.5);
      material.blending = blending;
      material.needsUpdate = true;
    });

    const starMaterial = this.stars.material as THREE.PointsMaterial;
    starMaterial.color.setHex(dark ? 0x93c5fd : 0x64748b);
    starMaterial.opacity = dark ? 0.55 : 0.35;
    starMaterial.blending = blending;
    starMaterial.needsUpdate = true;
  }

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointerX = nx;
    this.pointerY = ny;
    this.pointerInside = true;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    const hit = hits[0];
    const id = (hit?.object.userData.projectId as string | undefined) ?? null;
    this.hoveredId = id;
    this.canvas.style.cursor = id ? "pointer" : "grab";
    if (!id) {
      this.hideTip();
      return;
    }
    const project = this.projects.find((item) => item.id === id);
    if (!project) return;
    const reason = project.activeReasons.length
      ? project.activeReasons
          .map((item) => (item === "execution" ? "运行测试" : "对话中"))
          .join(" + ")
      : "空闲";
    this.tipEl.replaceChildren();
    const strong = document.createElement("strong");
    strong.textContent = project.name;
    const small = document.createElement("small");
    small.textContent = `${reason}${project.caseCount ? ` · ${project.caseCount} 用例` : ""}`;
    this.tipEl.append(strong, small);
    const left = Math.min(rect.width - 230, Math.max(8, event.clientX - rect.left + 14));
    const top = Math.min(rect.height - 72, Math.max(8, event.clientY - rect.top + 14));
    this.tipEl.style.left = `${left}px`;
    this.tipEl.style.top = `${top}px`;
    this.tipEl.classList.add("show");
  };

  private readonly handlePointerLeave = (): void => {
    this.pointerInside = false;
    this.pointerX = 0;
    this.pointerY = 0;
    this.hoveredId = null;
    this.canvas.style.cursor = "grab";
    this.hideTip();
  };

  private readonly handleClick = (event: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    const id = (hits[0]?.object.userData.projectId as string | undefined) ?? this.hoveredId;
    if (id) this.onSelect(id);
  };

  private readonly handleResize = (): void => {
    this.resize();
  };

  private hideTip(): void {
    this.tipEl.classList.remove("show");
  }

  private bindEvents(): void {
    this.canvas.addEventListener("pointermove", this.handlePointerMove);
    this.canvas.addEventListener("pointerleave", this.handlePointerLeave);
    this.canvas.addEventListener("click", this.handleClick);
    if (this.resizeObserverHolder) {
      this.resizeObserverHolder.observe(this.container);
    } else {
      window.addEventListener("resize", this.handleResize);
    }
  }

  private readonly resizeObserverHolder: ResizeObserver | null =
    typeof ResizeObserver !== "undefined" ? new ResizeObserver(this.handleResize) : null;

  private resize(): void {
    if (this.disposed) return;
    const width = this.container.clientWidth || 1;
    const height = this.container.clientHeight || 1;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    // Draw immediately: backgrounded tabs pause rAF, but setSize clears the canvas.
    this.renderer.render(this.scene, this.camera);
  }

  setTheme(theme: ThemeMode): void {
    if (this.theme === theme) return;
    this.theme = theme;
    this.applyEnvironmentTheme();
    if (this.projects.length) this.updateProjects(this.projects, this.selectedId);
    this.renderer.render(this.scene, this.camera);
  }

  setSelected(projectId: string | null): void {
    this.selectedId = projectId;
    for (const [id, node] of this.nodes) {
      const data = node.userData as unknown as NodeData;
      data.selected = id === projectId;
      data.ring.visible = data.active || data.selected;
    }
    if (!this.disposed) this.renderer.render(this.scene, this.camera);
  }

  private clearFlows(): void {
    for (const flow of this.flows) {
      this.flowGroup.remove(flow.sprite);
      flow.sprite.material.dispose();
    }
    this.flows.length = 0;
  }

  private createNode(project: DashboardProject, color: number, palette: Palette): THREE.Group {
    const node = new THREE.Group();
    const coreMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 24, 24),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }),
    );
    coreMesh.userData.projectId = project.id;
    node.add(coreMesh);

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.texture,
        color,
        transparent: true,
        opacity: 0.6,
        blending: palette.blending,
        depthWrite: false,
      }),
    );
    node.add(glow);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.34, 56),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        blending: palette.blending,
        depthWrite: false,
      }),
    );
    node.add(ring);

    const data: NodeData = {
      project,
      coreMesh,
      glow,
      ring,
      basePos: node.position.clone(),
      phase: hashPhase(project.id),
      scaleBase: 0.18,
      glowBase: 1.18,
      active: false,
      selected: false,
    };
    node.userData = data;
    this.nodesGroup.add(node);
    this.nodes.set(project.id, node);
    return node;
  }

  updateProjects(projects: DashboardProject[], selectedId: string | null): void {
    if (this.disposed) return;
    this.projects = projects;
    this.selectedId = selectedId;
    const palette = this.palette();
    const wanted = new Map(projects.map((project) => [project.id, project]));

    for (const [id, node] of this.nodes) {
      if (!wanted.has(id)) {
        this.nodesGroup.remove(node);
        disposeObject(node);
        this.nodes.delete(id);
      }
    }

    const ringDefs = [
      { radius: 3.15, y: 0.55 },
      { radius: 4.35, y: -0.35 },
      { radius: 5.55, y: 0.25 },
    ];
    const ordered = [...projects].sort((a, b) => a.id.localeCompare(b.id));
    const ringOf = ordered.map((_, index) => index % 3);
    const ringTotals = [0, 0, 0];
    ringOf.forEach((ringIndex) => {
      ringTotals[ringIndex] = (ringTotals[ringIndex] ?? 0) + 1;
    });
    const ringSeen = [0, 0, 0];

    ordered.forEach((project, index) => {
      const ringIndex = ringOf[index] ?? 0;
      const positionInRing = ringSeen[ringIndex] ?? 0;
      ringSeen[ringIndex] = positionInRing + 1;
      const ring = ringDefs[ringIndex] ?? ringDefs[0]!;
      const angle =
        (positionInRing / Math.max(1, ringTotals[ringIndex] ?? 1)) * Math.PI * 2 +
        ringIndex * 0.95 +
        0.35;
      const jitter = (((index * 37) % 7) - 3) * 0.07;
      const target = new THREE.Vector3(
        Math.cos(angle) * ring.radius,
        ring.y + jitter,
        Math.sin(angle) * ring.radius,
      );

      const hasExecution = project.activeReasons.includes("execution");
      const hasSession = project.activeReasons.includes("session");
      const active = project.active;
      const color = hasExecution
        ? palette.execution
        : hasSession
          ? palette.session
          : project.activityState === "recent"
            ? palette.recent
            : palette.idle;
      const sizeBase =
        (0.86 + (Math.min(Number(project.caseCount || 0), 30) / 30) * 0.34) * (active ? 1.3 : 1);

      let node = this.nodes.get(project.id);
      if (!node) node = this.createNode(project, color, palette);
      const data = node.userData as unknown as NodeData;
      data.project = project;
      data.basePos.copy(target);
      data.active = active;
      data.selected = project.id === selectedId;
      data.scaleBase = 0.18 * sizeBase;
      data.glowBase = 2.35 * sizeBase;

      data.coreMesh.material.color.setHex(color);
      data.coreMesh.material.opacity = active ? 1 : palette.coreOpacityIdle;
      data.glow.material.color.setHex(color);
      data.glow.material.opacity = active
        ? palette.glowActive
        : project.activityState === "recent"
          ? palette.glowRecent
          : palette.glowIdle;
      data.glow.material.blending = palette.blending;
      data.glow.material.needsUpdate = true;
      data.ring.material.color.setHex(color);
      data.ring.material.blending = palette.blending;
      data.ring.material.needsUpdate = true;
      data.ring.visible = active || project.id === selectedId;
      data.ring.scale.setScalar(3.0 * sizeBase);

      node.position.copy(target);
      node.scale.setScalar(data.scaleBase);
      data.coreMesh.scale.setScalar(1);
      data.glow.scale.setScalar(data.glowBase);
    });

    this.clearFlows();
    for (const project of projects) {
      if (!project.active) continue;
      const node = this.nodes.get(project.id);
      if (!node) continue;
      const data = node.userData as unknown as NodeData;
      const start = data.basePos.clone().multiplyScalar(0.9);
      const mid = data.basePos.clone().multiplyScalar(0.45);
      mid.y += 0.9;
      const curve = new THREE.QuadraticBezierCurve3(start, mid, new THREE.Vector3(0, 0, 0));
      const color = project.activeReasons.includes("execution") ? palette.execution : palette.session;
      for (let i = 0; i < 3; i += 1) {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: this.texture,
            color,
            transparent: true,
            opacity: 0.8,
            blending: palette.blending,
            depthWrite: false,
          }),
        );
        const size = 0.42 + Math.random() * 0.14;
        const offset = (i / 3 + (hashPhase(project.id) / (Math.PI * 2)) * 0.5) % 1;
        sprite.position.copy(curve.getPoint(offset));
        sprite.scale.setScalar(size * (1 - offset * 0.35));
        sprite.material.opacity = 0.85 * (1 - offset * 0.35);
        this.flowGroup.add(sprite);
        this.flows.push({
          sprite,
          curve,
          offset,
          speed: 0.17 + i * 0.025,
          size,
        });
      }
    }

    this.pickables = [];
    for (const node of this.nodes.values()) {
      const data = node.userData as unknown as NodeData;
      this.pickables.push(data.coreMesh);
    }
    this.setSelected(selectedId);
    this.renderer.render(this.scene, this.camera);
  }

  private readonly loop = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    if (document.hidden) return;
    const time = this.clock.getElapsedTime();

    this.root.rotation.y = time * 0.055;
    this.core.rotation.y = time * 0.26;
    this.core.rotation.x = Math.sin(time * 0.22) * 0.16;
    this.shell.rotation.y = -time * 0.16;
    this.shell.rotation.z = Math.sin(time * 0.18) * 0.12;
    this.stars.rotation.y = time * 0.012;
    const dark = this.theme === "dark";
    this.coreGlow.material.opacity = (dark ? 0.28 : 0.16) + Math.sin(time * 1.3) * (dark ? 0.07 : 0.04);

    for (const node of this.nodes.values()) {
      const data = node.userData as unknown as NodeData;
      const pulse = data.active ? 1 + Math.sin(time * 3.1 + data.phase) * 0.13 : 1;
      data.glow.scale.setScalar(data.glowBase * pulse);
      if (data.active) {
        node.scale.setScalar(data.scaleBase * (1 + Math.sin(time * 2.3 + data.phase) * 0.045));
      } else {
        node.scale.setScalar(data.scaleBase);
      }
      const ring = data.ring;
      if (data.active || data.selected) {
        ring.visible = true;
        ring.lookAt(this.camera.position);
        ring.rotateZ(time * (data.active ? 0.7 : 0.3) + data.phase);
        ring.material.opacity = data.selected ? 0.95 : 0.36 + Math.sin(time * 2.4 + data.phase) * 0.14;
        const ringBase = (data.glowBase / 2.35) * 3.0;
        ring.scale.setScalar(ringBase * (data.selected ? 1.18 : 1));
      } else {
        ring.visible = false;
      }
    }

    for (const flow of this.flows) {
      const k = (time * flow.speed + flow.offset) % 1;
      flow.sprite.position.copy(flow.curve.getPoint(k));
      flow.sprite.scale.setScalar(
        flow.size * (1 - k * 0.35) * (0.88 + Math.sin(time * 5 + flow.offset * 9) * 0.12),
      );
      flow.sprite.material.opacity = 0.85 * (1 - k * 0.35);
    }

    const targetX = this.pointerInside ? this.pointerX * 0.85 : 0;
    const targetY = 1.15 + (this.pointerInside ? this.pointerY * 0.45 : 0);
    this.camera.position.x += (targetX - this.camera.position.x) * 0.045;
    this.camera.position.y += (targetY - this.camera.position.y) * 0.045;
    this.camera.lookAt(0, 0, 0);

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserverHolder?.disconnect();
    this.canvas.removeEventListener("pointermove", this.handlePointerMove);
    this.canvas.removeEventListener("pointerleave", this.handlePointerLeave);
    this.canvas.removeEventListener("click", this.handleClick);
    window.removeEventListener("resize", this.handleResize);
    this.clearFlows();
    this.nodes.clear();
    this.pickables = [];
    disposeObject(this.scene);
    this.texture.dispose();
    try {
      this.renderer.forceContextLoss();
    } catch (error) {
      /* ignore context loss failures */
    }
    this.renderer.dispose();
  }
}

export function ProjectConstellation({
  projects,
  selectedId,
  theme,
  onSelect,
}: ProjectConstellationProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<Constellation | null>(null);
  const projectsRef = useRef(projects);
  const selectedRef = useRef(selectedId);
  const themeRef = useRef(theme);
  const onSelectRef = useRef(onSelect);
  const [failed, setFailed] = useState(false);

  projectsRef.current = projects;
  selectedRef.current = selectedId;
  themeRef.current = theme;
  onSelectRef.current = onSelect;

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const tip = tipRef.current;
    if (!canvas || !wrap || !tip) return;
    let instance: Constellation | null = null;
    try {
      instance = new Constellation(canvas, wrap, tip, themeRef.current);
      instance.setOnSelect((id) => onSelectRef.current(id));
      instance.updateProjects(projectsRef.current, selectedRef.current);
      instanceRef.current = instance;
      lastSnapshotRef.current = projectsRef.current
        .map((project) =>
          [
            project.id,
            project.name,
            project.active ? "1" : "0",
            project.activityState,
            project.activeReasons.join(","),
            project.caseCount,
          ].join(":"),
        )
        .join("|");
    } catch (error) {
      console.warn("[dashboard] 3D scene unavailable", error);
      setFailed(true);
      return;
    }
    return () => {
      instanceRef.current = null;
      instance?.dispose();
    };
  }, []);

  const sceneSnapshot = projects
    .map((project) =>
      [
        project.id,
        project.name,
        project.active ? "1" : "0",
        project.activityState,
        project.activeReasons.join(","),
        project.caseCount,
      ].join(":"),
    )
    .join("|");
  const lastSnapshotRef = useRef("");

  useEffect(() => {
    if (lastSnapshotRef.current === sceneSnapshot) return;
    lastSnapshotRef.current = sceneSnapshot;
    instanceRef.current?.updateProjects(projects, selectedRef.current);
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
      ) : (
        <canvas ref={canvasRef} className="dash-scene-canvas" aria-label="项目活动三维星图" />
      )}
      <div ref={tipRef} className="dash-scene-tip" />
    </div>
  );
}
