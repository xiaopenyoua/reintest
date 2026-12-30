import { useEffect, useState } from "react";
import type { ProjectDocumentRef } from "@reintest/shared";
import { Composer } from "../components/Composer";
import {
  NEW_PROJECT_SLASH_COMMANDS,
  buildSlashCommandPrompt,
  parseSlashCommand,
  slashCommandArgs,
} from "../commands";
import { authFetch } from "../keycloak";
import { useAppData } from "../app-data";
import { useGiteaRepos } from "../useGiteaRepos";
import { looksLikeSecretInput, SECRET_CHAT_WARNING } from "../secret-guard";

export interface NewProjectInput {
  text: string;
  documents: ProjectDocumentRef[];
  repoFullName?: string;
  command?: "setup";
  commandArgs?: string;
}

interface NewProjectPageProps {
  onCreate: (input: NewProjectInput) => Promise<boolean>;
}

export function NewProjectPage({ onCreate }: NewProjectPageProps) {
  const data = useAppData();
  const { repos, loading: reposLoading, error: reposError, load: loadRepos } =
    useGiteaRepos();
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<
    Array<{ id: string; name: string; path: string }>
  >([]);
  const [repo, setRepo] = useState<string | null>(null);
  const [repoMenuSignal, setRepoMenuSignal] = useState(0);
  const [model, setModel] = useState("");
  const matchedCommand = parseSlashCommand(value);
  const disallowedCommand =
    matchedCommand && matchedCommand.name !== "setup" ? matchedCommand : null;
  const isSetupCommand = matchedCommand?.name === "setup";
  const commandArgs = isSetupCommand ? slashCommandArgs(value) : "";

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const workspaceId = data.activeWorkspaceId;
      const query = workspaceId
        ? `?workspaceId=${encodeURIComponent(workspaceId)}`
        : "";
      const response = await authFetch(`/api/v1/agent/model${query}`);
      if (cancelled || !response.ok) return;
      const body = (await response.json()) as { model?: string };
      if (body.model) setModel(body.model);
    })();
    return () => {
      cancelled = true;
    };
  }, [data.activeWorkspaceId]);

  const uploadAttachment = async (file: File) => {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] ?? "" : dataUrl;
      const response = await authFetch("/api/v1/uploads", {
        method: "POST",
        body: JSON.stringify({
          name: file.name,
          mimeType: file.type,
          data: base64,
          workspaceId: data.activeWorkspaceId,
        }),
      });
      if (!response.ok) return;
      const created = (await response.json()) as { id: string; name: string; path: string };
      setAttachments((prev) => [...prev, created]);
    } catch {
      /* ignore upload failure */
    }
  };

  const withAttachments = (text: string) => {
    let out = text;
    if (attachments.length) {
      out += `\n\n附件：\n${attachments
        .map((item) => `- ${item.name}`)
        .join("\n")}`;
    }
    if (repo) out += `\n\n关联代码仓库：${repo}`;
    return out;
  };

  const submit = async () => {
    if (disallowedCommand) {
      setSubmitError("创建项目页面仅支持 /setup 指令。");
      return;
    }
    if (!value.trim() || submitting) return;
    const text = isSetupCommand
      ? buildSlashCommandPrompt("setup", commandArgs)
      : value.trim();
    if (looksLikeSecretInput(text)) {
      setSubmitError(SECRET_CHAT_WARNING);
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const ok = await onCreate({
        text: withAttachments(text),
        documents: attachments.map((item) => ({ name: item.name, path: item.path })),
        ...(repo ? { repoFullName: repo } : {}),
        ...(isSetupCommand ? { command: "setup" as const, commandArgs } : {}),
      });
      if (ok) {
        setValue("");
        setAttachments([]);
        setRepo(null);
      } else {
        setSubmitError("创建失败，请稍后重试；输入内容已保留。");
      }
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : "创建失败，请稍后重试。",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="new-project-main">
      <div className="new-project-inner">
        <div className="big-mark">R</div>
        <h1>我们要测试什么？</h1>
        <p className="new-project-sub">
          把应用地址交给 Agent，它会创建项目并编写测试。
        </p>
        <Composer
          placeholder="粘贴应用地址或描述你想测试的内容"
          value={value}
          disabled={submitting}
          sendDisabled={submitting || Boolean(disallowedCommand)}
          onChange={setValue}
          commands={NEW_PROJECT_SLASH_COMMANDS}
          onCommand={(command) => setValue(`/${command.name} `)}
          model={model || undefined}
          attachments={attachments}
          onUploadFile={(file) => void uploadAttachment(file)}
          onRemoveAttachment={(id) =>
            setAttachments((prev) => prev.filter((item) => item.id !== id))
          }
          repo={repo}
          onRemoveRepo={() => setRepo(null)}
          repos={repos}
          reposLoading={reposLoading}
          reposError={reposError}
          onLoadRepos={(force) => void loadRepos(force)}
          onSelectRepo={setRepo}
          repoMenuSignal={repoMenuSignal}
          onSend={() => void submit()}
          autoFocus
        />
        {disallowedCommand ? (
          <div className="global-error" role="alert">
            创建项目页面仅支持 /setup 指令。
          </div>
        ) : (
          submitError && <div className="global-error">{submitError}</div>
        )}

        <div className="start-heading">从现有内容开始</div>
        <div className="start-cards">
          <button className="start-card" onClick={() => setValue("测试 https://")}>
            <div className="start-preview live">
              <span className="mini-url">https://</span>
              <span className="mini-cta">测试 https://</span>
            </div>
            <strong>线上应用</strong>
            <span>可在线访问</span>
          </button>
          <button
            className="start-card"
            onClick={() => setRepoMenuSignal((n) => n + 1)}
          >
            <div className="start-preview repo">
              <span className="mini-repo">owner/repo</span>
              <span className="mini-cta">Add GitHub Repo</span>
            </div>
            <strong>代码仓库</strong>
            <span>每个项目一个</span>
          </button>
          <button className="start-card" onClick={() => setValue("优先测试结算流程")}>
            <div className="start-preview focus">
              <span className="mini-flow">☑ Checkout <i>first</i></span>
              <span className="mini-flow muted">☐ Sign up</span>
              <span className="mini-cta">Focus on</span>
            </div>
            <strong>优先关注</strong>
            <span>优先测试</span>
          </button>
        </div>
      </div>
    </div>
  );
}
