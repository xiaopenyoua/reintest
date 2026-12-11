import { useEffect, useState } from "react";
import { Composer } from "../components/Composer";
import { SLASH_COMMANDS } from "../commands";
import { authFetch } from "../keycloak";

interface NewProjectPageProps {
  onCreate: (text: string) => Promise<boolean>;
}

export function NewProjectPage({ onCreate }: NewProjectPageProps) {
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<
    Array<{ id: string; name: string; path: string }>
  >([]);
  const [model, setModel] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const response = await authFetch("/api/v1/agent/model");
      if (cancelled || !response.ok) return;
      const body = (await response.json()) as { model?: string };
      if (body.model) setModel(body.model);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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
        body: JSON.stringify({ name: file.name, mimeType: file.type, data: base64 }),
      });
      if (!response.ok) return;
      const created = (await response.json()) as { id: string; name: string; path: string };
      setAttachments((prev) => [...prev, created]);
    } catch {
      /* ignore upload failure */
    }
  };

  const withAttachments = (text: string) =>
    attachments.length
      ? `${text}\n\n附件：\n${attachments
          .map((item) => `- ${item.name}（${item.path}）`)
          .join("\n")}`
      : text;

  const submit = async () => {
    if (!value.trim() || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const ok = await onCreate(withAttachments(value.trim()));
      if (ok) {
        setValue("");
        setAttachments([]);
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
          placeholder="粘贴应用地址或 Git 仓库，或描述你想测试的内容"
          value={value}
          disabled={submitting}
          sendDisabled={submitting}
          onChange={setValue}
          commands={SLASH_COMMANDS}
          model={model || undefined}
          attachments={attachments}
          onUploadFile={(file) => void uploadAttachment(file)}
          onRemoveAttachment={(id) =>
            setAttachments((prev) => prev.filter((item) => item.id !== id))
          }
          onSend={() => void submit()}
          autoFocus
        />
        {submitError && <div className="global-error">{submitError}</div>}

        <div className="start-heading">从现有内容开始</div>
        <div className="start-cards">
          <button className="start-card" onClick={() => setValue("https://")}>
            <div className="start-preview live">
              <span className="mini-url">https://</span>
              <span className="mini-cta">测试 https://</span>
            </div>
            <strong>线上应用</strong>
            <span>可在线访问</span>
          </button>
          <button className="start-card" onClick={() => setValue("github.com/")}>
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
        <div className="cli-hint">
          或从 <button className="link-button">CLI</button>
        </div>
      </div>
    </div>
  );
}
