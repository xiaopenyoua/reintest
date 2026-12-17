import { useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { authFetch } from "../keycloak";
import "./run-grounding-map.css";

interface GroundingPage {
  url: string;
  title?: string;
  status?: number | null;
  screenshotPath?: string;
  error?: string;
  at?: string;
}

interface GroundingEntry {
  status?: string;
  pages?: GroundingPage[];
  activeIndex?: number;
  updatedAt?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface GroundingView {
  rowByCase: Map<string, number>;
  pages: Array<{
    caseKey: string;
    pageIndex: number;
    page: GroundingPage;
    active: boolean;
  }>;
  focusId: string | null;
  running: boolean;
}

const NODE_W = 268;
const NODE_H = 214;
const GAP_X = 96;
const GAP_Y = 110;

function pathLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return url;
  }
}

export function getGroundingEntries(
  stats: Record<string, unknown> | null | undefined,
): GroundingView | null {
  const raw = stats?.grounding;
  if (!raw || typeof raw !== "object") return null;
  const entries = Object.entries(raw as Record<string, GroundingEntry>)
    .filter(([, entry]) => entry && Array.isArray(entry.pages) && entry.pages.length > 0)
    .sort((a, b) =>
      String(a[1].startedAt ?? a[1].updatedAt ?? "").localeCompare(
        String(b[1].startedAt ?? b[1].updatedAt ?? ""),
      ),
    );
  if (!entries.length) return null;

  const runningEntries = entries.filter(([, entry]) => entry.status === "running");
  const focusEntry = (runningEntries.length ? runningEntries : entries)
    .slice()
    .sort((a, b) =>
      String(a[1].updatedAt ?? "").localeCompare(String(b[1].updatedAt ?? "")),
    )
    .pop();
  const focusCase = focusEntry?.[0] ?? null;
  const focusIndex =
    focusEntry?.[1].activeIndex ??
    (focusEntry?.[1].pages ? focusEntry[1].pages!.length - 1 : -1);

  const rowByCase = new Map<string, number>();
  const pages: GroundingView["pages"] = [];
  entries.forEach(([caseKey, entry], row) => {
    rowByCase.set(caseKey, row);
    const list = entry.pages ?? [];
    list.forEach((page, pageIndex) => {
      pages.push({
        caseKey,
        pageIndex,
        page,
        active:
          caseKey === focusCase &&
          pageIndex === focusIndex &&
          (runningEntries.length > 0 || entry.status === "running"),
      });
    });
  });

  const focusId =
    focusCase !== null && focusIndex >= 0 ? `${focusCase}::${focusIndex}` : null;
  return {
    rowByCase,
    pages,
    focusId,
    running: runningEntries.length > 0,
  };
}

type GroundNodeData = {
  runId: string;
  caseKey: string;
  pageIndex: number;
  page: GroundingPage;
  active: boolean;
  running: boolean;
};

type GroundNode = Node<GroundNodeData, "groundPage">;

function GroundingThumb({
  runId,
  caseKey,
  pageIndex,
  page,
}: {
  runId: string;
  caseKey: string;
  pageIndex: number;
  page: GroundingPage;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const hasShot = Boolean(page.screenshotPath);
  useEffect(() => {
    if (!hasShot) return;
    let revoked: string | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const response = await authFetch(
          `/api/v1/executions/${runId}/grounding/${encodeURIComponent(caseKey)}/${pageIndex}/asset`,
        );
        if (!response.ok || cancelled) return;
        const blob = await response.blob();
        revoked = URL.createObjectURL(blob);
        if (!cancelled) setUrl(revoked);
      } catch {
        // ignore missing thumbnail
      }
    })();
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [runId, caseKey, pageIndex, hasShot]);
  if (!hasShot || !url) {
    return (
      <div className="run-grounding-thumb placeholder">
        {!hasShot && page.error ? (
          <span>取证失败</span>
        ) : (
          <span className="run-map-thumb-skeleton" />
        )}
      </div>
    );
  }
  return (
    <div className="run-grounding-thumb">
      <img src={url} alt={page.title ?? "页面取证截图"} />
    </div>
  );
}

function GroundPageNode({ data }: NodeProps<GroundNode>) {
  return (
    <div className={`run-grounding-card${data.active ? " active" : ""}`}>
      <Handle type="target" position={Position.Left} className="run-grounding-handle" />
      <GroundingThumb
        runId={data.runId}
        caseKey={data.caseKey}
        pageIndex={data.pageIndex}
        page={data.page}
      />
      <div className="run-grounding-meta">
        <span className="run-grounding-case">
          {data.caseKey}
          {data.active && data.running ? <i className="run-grounding-live" /> : null}
        </span>
        <strong title={pathLabel(data.page.url)}>{pathLabel(data.page.url)}</strong>
        <span className="run-grounding-sub">
          {data.page.title || data.page.url}
        </span>
      </div>
      <Handle type="source" position={Position.Right} className="run-grounding-handle" />
    </div>
  );
}

const nodeTypes = { groundPage: GroundPageNode };

function GroundingCamera({
  focusId,
  running,
  count,
}: {
  focusId: string | null;
  running: boolean;
  count: number;
}) {
  const flow = useReactFlow();
  const lastFocus = useRef<string | null>(null);
  useEffect(() => {
    if (running && focusId) {
      if (lastFocus.current === focusId) return;
      lastFocus.current = focusId;
      window.setTimeout(() => {
        const node = flow.getNode(focusId);
        if (!node) return;
        void flow.setCenter(
          node.position.x + NODE_W / 2,
          node.position.y + NODE_H / 2,
          { zoom: 1.18, duration: 900 },
        );
      }, 60);
      return;
    }
    if (!running) {
      lastFocus.current = null;
      const timer = window.setTimeout(() => {
        void flow.fitView({ padding: 0.24, duration: 700, maxZoom: 1.1 });
      }, 80);
      return () => window.clearTimeout(timer);
    }
  }, [focusId, running, count, flow]);
  return null;
}

export default function RunGroundingMap({
  runId,
  stats,
}: {
  runId: string;
  stats?: Record<string, unknown> | null;
}) {
  const view = useMemo(() => getGroundingEntries(stats), [stats]);
  const { nodes, edges } = useMemo(() => {
    if (!view) return { nodes: [] as GroundNode[], edges: [] as Edge[] };
    const countByCase = new Map<string, number>();
    const nodeList: GroundNode[] = view.pages.map((item) => {
      const row = view.rowByCase.get(item.caseKey) ?? 0;
      const col = countByCase.get(item.caseKey) ?? 0;
      countByCase.set(item.caseKey, col + 1);
      return {
        id: `${item.caseKey}::${item.pageIndex}`,
        type: "groundPage",
        position: { x: col * (NODE_W + GAP_X), y: row * (NODE_H + GAP_Y) },
        data: {
          runId,
          caseKey: item.caseKey,
          pageIndex: item.pageIndex,
          page: item.page,
          active: item.active,
          running: view.running,
        },
        draggable: false,
        selectable: false,
        connectable: false,
      };
    });
    const edgeList: Edge[] = [];
    const byCase = new Map<string, GroundNode[]>();
    for (const node of nodeList) {
      const list = byCase.get(node.data.caseKey) ?? [];
      list.push(node);
      byCase.set(node.data.caseKey, list);
    }
    for (const list of byCase.values()) {
      for (let i = 0; i < list.length - 1; i += 1) {
        const from = list[i];
        const to = list[i + 1];
        if (!from || !to) continue;
        edgeList.push({
          id: `${from.id}->${to.id}`,
          source: from.id,
          target: to.id,
          animated: to.data.active && view.running,
          className: to.data.active ? "run-grounding-edge active" : "run-grounding-edge",
        });
      }
    }
    return { nodes: nodeList, edges: edgeList };
  }, [runId, view]);

  if (!view) return null;

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      fitView
      fitViewOptions={{ padding: 0.26 }}
      minZoom={0.2}
      maxZoom={2.5}
      nodesConnectable={false}
      nodesDraggable={false}
      elementsSelectable={false}
      proOptions={{ hideAttribution: true }}
    >
      <Background
        variant={BackgroundVariant.Dots}
        gap={18}
        size={1.5}
        color="var(--border-strong)"
      />
      <GroundingCamera focusId={view.focusId} running={view.running} count={nodes.length} />
    </ReactFlow>
  );
}
