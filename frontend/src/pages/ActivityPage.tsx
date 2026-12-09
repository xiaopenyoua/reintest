import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, FolderPlus, PlayCircle, MessageSquare, Settings2 } from "lucide-react";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";

interface ActivityItem {
  id: string;
  kind: "project" | "run" | "session" | "audit";
  title: string;
  detail?: string;
  at: string;
}

interface ActivityResponse {
  items: ActivityItem[];
  total: number;
  hasMore: boolean;
}

const PAGE_SIZE = 20;

const KIND_ICON = {
  project: FolderPlus,
  run: PlayCircle,
  session: MessageSquare,
  audit: Settings2,
} as const;

const KIND_LABEL = {
  project: "项目",
  run: "运行",
  session: "会话",
  audit: "操作",
} as const;

function timeAgo(value: string): string {
  const diff = Date.now() - new Date(value).getTime();
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

export function ActivityPage() {
  const data = useAppData();
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | ActivityItem["kind"]>("all");
  const workspaceId = data.activeWorkspaceId;
  const loadedRef = useRef(0);
  const workspaceRef = useRef<string | null>(workspaceId ?? null);

  const load = useCallback(
    async (offset: number, append: boolean) => {
      if (!workspaceId) return;
      setLoading(true);
      try {
        const response = await authFetch(
          `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/activity?limit=${PAGE_SIZE}&offset=${offset}`,
        );
        if (workspaceRef.current !== workspaceId) return;
        if (!response.ok) {
          setError(`加载工作区动态失败：${response.status}`);
          return;
        }
        const body = (await response.json()) as ActivityResponse;
        if (workspaceRef.current !== workspaceId) return;
        const next = body.items ?? [];
        loadedRef.current = offset + next.length;
        setItems((previous) => (append ? [...previous, ...next] : next));
        setHasMore(body.hasMore ?? false);
        setError(null);
      } catch {
        if (workspaceRef.current === workspaceId) setError("加载工作区动态失败");
      } finally {
        if (workspaceRef.current === workspaceId) setLoading(false);
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    workspaceRef.current = workspaceId ?? null;
    loadedRef.current = 0;
    setItems([]);
    setHasMore(false);
    setLoading(false);
    setError(null);
    if (!workspaceId) return;
    void load(0, false);
    const timer = window.setInterval(() => {
      if (loadedRef.current <= PAGE_SIZE) void load(0, false);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [workspaceId, load]);

  const visible = items.filter((item) => filter === "all" || item.kind === filter);

  return (
    <div className="projects-main">
      <div className="breadcrumb">工作区动态</div>
      <div className="page-heading">
        <div>
          <h1>工作区动态</h1>
          <p>这个工作区里最近发生的项目、会话和运行。</p>
        </div>
      </div>
      {error && <div className="global-error">{error}</div>}
      <div className="toolbar">
        <select
          className="setup-input run-filter"
          value={filter}
          onChange={(event) => setFilter(event.target.value as typeof filter)}
        >
          <option value="all">全部动态</option>
          <option value="project">项目</option>
          <option value="session">会话</option>
          <option value="run">运行</option>
          <option value="audit">操作</option>
        </select>
      </div>
      <div className="activity-list">
        {visible.map((item) => {
          const Icon = KIND_ICON[item.kind] ?? Activity;
          return (
            <div className="activity-row" key={item.id}>
              <span className={`activity-icon activity-${item.kind}`}>
                <Icon size={15} />
              </span>
              <div className="activity-body">
                <strong>{item.title}</strong>
                {item.detail && <span>{item.detail}</span>}
              </div>
              <span className="activity-kind">{KIND_LABEL[item.kind] ?? item.kind}</span>
              <span className="activity-time">{timeAgo(item.at)}</span>
            </div>
          );
        })}
        {!items.length && !loading && <div className="empty-panel">还没有动态。</div>}
      </div>
      {hasMore && (
        <div className="load-more-row">
          <button
            className="secondary-button"
            disabled={loading}
            onClick={() => void load(loadedRef.current, true)}
          >
            {loading ? "加载中…" : "加载更多"}
          </button>
        </div>
      )}
    </div>
  );
}
