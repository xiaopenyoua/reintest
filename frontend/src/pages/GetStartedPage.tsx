import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, ChevronDown, Circle, FolderPlus, GitBranch, PlayCircle, Users } from "lucide-react";
import { useAppData } from "../app-data";
import { authFetch } from "../keycloak";

interface ActivityItem {
  id: string;
  kind: "project" | "run" | "session";
}

export function GetStartedPage() {
  const data = useAppData();
  const navigate = useNavigate();
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [members, setMembers] = useState<Array<{ userId: string; role: string }>>([]);
  const [usage, setUsage] = useState<{ runs: number; repos: number } | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const workspaceId = data.activeWorkspaceId;

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    void (async () => {
      const [activityResponse, memberResponse] = await Promise.all([
        authFetch(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/activity`),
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
      if (activityResponse.ok) {
        const body = (await activityResponse.json()) as { items: ActivityItem[] };
        setActivity(body.items ?? []);
      }
      if (memberResponse.ok) {
        setMembers((await memberResponse.json()) as Array<{ userId: string; role: string }>);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  const hasProject = data.projectRows.length > 0;
  const hasRun = usage ? usage.runs > 0 : activity.some((item) => item.kind === "run");
  const hasRepo = usage ? usage.repos > 0 : false;
  const hasTeam = members.length > 1;
  const tasks = [hasProject, hasRun, hasRepo, hasTeam];
  const done = tasks.filter(Boolean).length;

  const items = [
    {
      icon: <FolderPlus size={16} />,
      detail: "告诉 Agent 要测的地址或需求，它会先探索应用，再给出可审阅的测试计划。",
      title: "创建你的第一个项目",
      body: "把要测的地址、需求或工单交给 Agent，它会整理成一份可审阅的测试计划。",
      done: hasProject,
      action: "查看项目",
      onAction: () => navigate("/projects"),
    },
    {
      icon: <PlayCircle size={16} />,
      detail: "在计划面板点「应用并运行」，Agent 会在真实浏览器里逐条执行，并保留截图与步骤。",
      title: "运行第一次测试",
      body: "计划确认后，Agent 会编写并在真实浏览器里运行测试，并逐条分析失败原因。",
      done: hasRun,
      action: "查看测试运行",
      onAction: () => navigate("/projects"),
    },
    {
      icon: <GitBranch size={16} />,
      detail: "关联 Gitea 仓库后，Agent 能读到页面背后的实现，断言会更贴近真实行为。",
      title: "关联代码仓",
      body: "关联 Gitea 仓库后，Agent 会读代码来写更准的用例。",
      done: hasRepo,
      action: "添加代码",
      onAction: () => navigate("/projects/new"),
    },
    {
      icon: <Users size={16} />,
      detail: "把失败结果分享给团队，成员可以复用同一份计划与运行记录。",
      title: "邀请团队成员",
      body: "团队成员能看到运行结果，也能把失败交给自己的编码 Agent 处理。",
      done: hasTeam,
      action: "查看成员",
      onAction: () => navigate("/settings"),
    },
  ];

  const currentIndex = items.findIndex((item) => !item.done);

  return (
    <div className="projects-main get-started-main">
      <div className="breadcrumb">开始使用</div>
      <div className="page-heading">
        <div>
          <h1>开始使用</h1>
          <p>四件一次性的事情：第一个项目、第一次运行、代码仓，以及你的团队。</p>
        </div>
      </div>

      <div className="get-started-progress">
        <strong>{done}</strong>
        <span>of</span>
        <strong>{tasks.length}</strong>
        <span>项已完成</span>
      </div>
      <div className="get-started-bar" aria-hidden="true">
        <span style={{ width: `${Math.round((done / tasks.length) * 100)}%` }} />
      </div>

      <div className="get-started-list">
        {items.map((item, index) => (
          <div
            className={`get-started-task ${item.done ? "done" : ""} ${index === currentIndex ? "current" : ""}`}
            key={item.title}
          >
            <span className="get-started-index">{index + 1}</span>
            <span className="get-started-check">
              {item.done ? <CheckCircle2 size={18} /> : <Circle size={18} />}
            </span>
            <button
              className="get-started-body get-started-toggle"
              aria-expanded={expanded === index}
              onClick={() => setExpanded(expanded === index ? null : index)}
            >
              <strong>
                <span className="get-started-icon">{item.icon}</span>
                {item.title}
              </strong>
              <p>{item.body}</p>
              {expanded === index && (
                <p className="get-started-detail">{item.detail}</p>
              )}
            </button>
            <ChevronDown
              size={15}
              className={`muted-icon get-started-chevron ${expanded === index ? "open" : ""}`}
            />
            <button className="secondary-button" onClick={item.onAction}>
              {item.action}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
