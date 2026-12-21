import { useEffect, useRef } from "react";
import * as THREE from "three";

export interface CaseSphereCase {
  caseKey: string;
  title?: string;
  priority: string | null;
}

type PriorityLevel = "high" | "medium" | "low";

function priorityLevel(priority: string | null | undefined): PriorityLevel {
  const value = String(priority ?? "").trim().toLowerCase();
  if (value === "high" || value === "p0" || value === "高") return "high";
  if (value === "low" || value === "p2" || value === "低") return "low";
  return "medium";
}

const PRIORITY_COLORS: Record<PriorityLevel, number> = {
  high: 0xfb7185,
  medium: 0xfbbf24,
  low: 0x38bdf8,
};

const PRIORITY_SCALES: Record<PriorityLevel, number> = {
  high: 1.15,
  medium: 0.92,
  low: 0.72,
};

class CaseSphereScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly root = new THREE.Group();
  private readonly shell: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly geometry = new THREE.SphereGeometry(1, 18, 14);
  private readonly material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.34,
    metalness: 0.12,
  });
  private readonly clock = new THREE.Clock();
  private readonly reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  private readonly resizeObserver: ResizeObserver | null;

  private balls: THREE.InstancedMesh | null = null;
  private signature = "";
  private rafId = 0;
  private elapsed = 0;
  private disposed = false;
  private targetX = 0;
  private targetY = 0;
  private pointerX = 0;
  private pointerY = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly container: HTMLElement,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 40);
    this.camera.position.set(0, 0, 5.1);

    this.scene.add(this.root);
    this.shell = new THREE.Mesh(
      new THREE.SphereGeometry(1.55, 18, 12),
      new THREE.MeshBasicMaterial({
        color: 0x64748b,
        wireframe: true,
        transparent: true,
        opacity: 0.16,
      }),
    );
    this.root.add(this.shell);

    this.scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(3, 4, 5);
    this.scene.add(key);
    const rim = new THREE.PointLight(0x38bdf8, 18, 12);
    rim.position.set(-3, -2, -3);
    this.scene.add(rim);

    this.resizeObserver =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => this.resize())
        : null;
    if (this.resizeObserver) this.resizeObserver.observe(container);
    else window.addEventListener("resize", this.handleResize);
    this.container.addEventListener("pointermove", this.handlePointerMove);
    this.container.addEventListener("pointerleave", this.handlePointerLeave);

    this.resize();
    if (this.reducedMotion) this.renderOnce();
    else this.rafId = requestAnimationFrame(this.loop);
  }

  setCases(cases: CaseSphereCase[]): void {
    if (this.disposed) return;
    const signature = cases
      .map((item) => `${item.caseKey}:${priorityLevel(item.priority)}`)
      .join("|");
    if (signature === this.signature) return;
    this.signature = signature;

    if (this.balls) {
      this.root.remove(this.balls);
      this.balls.dispose();
      this.balls = null;
    }
    if (!cases.length) {
      this.renderOnce();
      return;
    }

    const count = cases.length;
    const ballRadius =
      count <= 8
        ? 0.14
        : count <= 20
          ? 0.11
          : count <= 50
            ? 0.09
            : count <= 100
              ? 0.075
              : 0.062;
    const shellRadius = 1.4;
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, count);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    for (let index = 0; index < count; index += 1) {
      const item = cases[index]!;
      const y = count === 1 ? 0 : 1 - (index / (count - 1)) * 2;
      const radial = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = index * goldenAngle;
      dummy.position.set(
        Math.cos(theta) * radial * shellRadius,
        y * shellRadius,
        Math.sin(theta) * radial * shellRadius,
      );
      const scale = ballRadius * PRIORITY_SCALES[priorityLevel(item.priority)];
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      mesh.setColorAt(index, color.setHex(PRIORITY_COLORS[priorityLevel(item.priority)]));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.root.add(mesh);
    this.balls = mesh;
    if (this.reducedMotion) this.renderOnce();
  }

  private resize(): void {
    if (this.disposed) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.reducedMotion) this.renderOnce();
  }

  private readonly handleResize = (): void => {
    this.resize();
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const rect = this.container.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.targetX = Math.max(
      -1,
      Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1),
    );
    this.targetY = Math.max(
      -1,
      Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1),
    );
  };

  private readonly handlePointerLeave = (): void => {
    this.targetX = 0;
    this.targetY = 0;
  };

  private readonly loop = (): void => {
    if (this.disposed) return;
    const delta = Math.min(this.clock.getDelta(), 0.05);
    this.elapsed += delta;
    this.root.rotation.y += delta * 0.34;
    this.root.rotation.x = 0.22 + Math.sin(this.elapsed * 0.55) * 0.1;
    this.pointerX += (this.targetX - this.pointerX) * 0.06;
    this.pointerY += (this.targetY - this.pointerY) * 0.06;
    this.root.position.y = this.pointerY * 0.12;
    this.camera.position.x = this.pointerX * 0.4;
    this.camera.lookAt(0, 0, 0);
    this.renderer.render(this.scene, this.camera);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private renderOnce(): void {
    if (this.disposed) return;
    this.root.rotation.set(0.22, 0.65, 0);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    window.removeEventListener("resize", this.handleResize);
    this.container.removeEventListener("pointermove", this.handlePointerMove);
    this.container.removeEventListener("pointerleave", this.handlePointerLeave);
    this.balls?.dispose();
    this.geometry.dispose();
    this.material.dispose();
    this.shell.geometry.dispose();
    this.shell.material.dispose();
    this.renderer.dispose();
  }
}

export function CaseParticleSphere({ cases }: { cases: CaseSphereCase[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<CaseSphereScene | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    let scene: CaseSphereScene;
    try {
      scene = new CaseSphereScene(canvas, container);
    } catch {
      return;
    }
    sceneRef.current = scene;
    scene.setCases(cases);
    return () => {
      sceneRef.current = null;
      scene.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    sceneRef.current?.setCases(cases);
  }, [cases]);

  return (
    <div
      className="case-sphere-wrap"
      ref={containerRef}
      role="img"
      aria-label={`用例粒子球，共 ${cases.length} 条用例，颜色表示优先级`}
      title="用例粒子球：每个球代表一条测试用例，颜色表示优先级"
    >
      <canvas ref={canvasRef} />
      <div className="case-sphere-legend" aria-hidden="true">
        <span><i className="case-sphere-dot case-sphere-dot--high" />High</span>
        <span><i className="case-sphere-dot case-sphere-dot--medium" />Medium</span>
        <span><i className="case-sphere-dot case-sphere-dot--low" />Low</span>
      </div>
    </div>
  );
}
