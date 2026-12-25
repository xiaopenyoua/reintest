import { useRef, useState } from "react";
import {
  ArrowUp,
  ChevronRight,
  GitBranch,
  Paperclip,
  Plus,
  RefreshCw,
  Square,
} from "lucide-react";
import type { GiteaRepoSummary } from "@reintest/shared";

export interface SlashCommand {
  name: string;
  description: string;
  prompt: string;
}

interface ComposerProps {
  placeholder: string;
  value?: string;
  disabled?: boolean;
  sendDisabled?: boolean;
  running?: boolean;
  model?: string;
  commands?: SlashCommand[];
  onChange?: (value: string) => void;
  onSend?: () => void;
  onStop?: () => void;
  onAttach?: (kind: "file" | "code") => void;
  attachments?: Array<{ id: string; name: string }>;
  onUploadFile?: (file: File) => void;
  onRemoveAttachment?: (id: string) => void;
  repo?: string | null;
  onRemoveRepo?: () => void;
  repos?: GiteaRepoSummary[];
  reposLoading?: boolean;
  reposError?: string | null;
  onLoadRepos?: (force?: boolean) => void;
  onSelectRepo?: (fullName: string) => void;
  autoFocus?: boolean;
}

function PiLogo() {
  return (
    <svg
      viewBox="0 0 4 4"
      width="14"
      height="14"
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      <rect x="0" y="0" width="1" height="1" fill="#e48a7a" />
      <rect x="1" y="0" width="1" height="1" fill="#e48a7a" />
      <rect x="2" y="0" width="1" height="1" fill="#e48a7a" />
      <rect x="0" y="1" width="1" height="1" fill="#4f8eb3" />
      <rect x="2" y="1" width="1" height="1" fill="#e48a7a" />
      <rect x="0" y="2" width="1" height="1" fill="#4f8eb3" />
      <rect x="1" y="2" width="1" height="1" fill="#4f8eb3" />
      <rect x="3" y="2" width="1" height="1" fill="#eab65d" />
      <rect x="0" y="3" width="1" height="1" fill="#4f8eb3" />
      <rect x="3" y="3" width="1" height="1" fill="#eab65d" />
    </svg>
  );
}

export function Composer({
  placeholder,
  value = "",
  disabled = false,
  sendDisabled = false,
  running = false,
  model = "Agent 模型",
  commands = [],
  onChange,
  onSend,
  onStop,
  onAttach,
  attachments = [],
  onUploadFile,
  onRemoveAttachment,
  repo = null,
  onRemoveRepo,
  repos = [],
  reposLoading = false,
  reposError = null,
  onLoadRepos,
  onSelectRepo,
  autoFocus,
}: ComposerProps) {
  const [attachOpen, setAttachOpen] = useState(false);
  const [repoFlyout, setRepoFlyout] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [paletteForced, setPaletteForced] = useState(false);
  const trimmed = value.trimStart();
  const showPalette =
    commands.length > 0 &&
    (paletteForced || (trimmed.startsWith("/") && !trimmed.includes("\n")));
  const paletteItems = showPalette
    ? paletteForced && !trimmed.startsWith("/")
      ? commands
      : commands.filter((command) => command.name.startsWith(trimmed.slice(1).toLowerCase()))
    : [];

  const closeAttach = () => {
    setAttachOpen(false);
    setRepoFlyout(false);
  };

  const chooseRepo = (fullName: string) => {
    closeAttach();
    onSelectRepo?.(fullName);
  };

  return (
    <div className={`composer ${disabled ? "disabled" : ""}`}>
      {(attachments.length > 0 || repo) && (
        <div className="composer-attachments">
          {repo && (
            <span className="attachment-chip repo-chip">
              <GitBranch size={12} />
              <span className="attachment-name">{repo}</span>
              <button
                type="button"
                className="attachment-remove"
                aria-label={`移除代码仓库 ${repo}`}
                onClick={() => onRemoveRepo?.()}
              >
                ×
              </button>
            </span>
          )}
          {attachments.map((item) => (
            <span className="attachment-chip" key={item.id}>
              <Paperclip size={12} />
              <span className="attachment-name">{item.name}</span>
              <button
                type="button"
                className="attachment-remove"
                aria-label={`移除 ${item.name}`}
                onClick={() => onRemoveAttachment?.(item.id)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        rows={1}
        onChange={(event) => onChange?.(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (!sendDisabled && value.trim()) onSend?.();
          }
        }}
      />
      {showPalette && paletteItems.length > 0 && (
        <div className="slash-palette" role="menu">
          {paletteItems.map((command) => (
            <button
              key={command.name}
              role="menuitem"
              className="slash-item"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange?.(command.prompt);
                setPaletteForced(false);
              }}
            >
              <span className="slash-name">/{command.name}</span>
              <span className="slash-desc">{command.description}</span>
            </button>
          ))}
        </div>
      )}
      <div className="composer-row">
        <div className="composer-left">
          <div className="composer-attach">
            <button
              className="composer-icon"
              title="添加文档或代码仓库"
              disabled={disabled}
              aria-expanded={attachOpen}
              onClick={() => {
                if (attachOpen) closeAttach();
                else setAttachOpen(true);
              }}
            >
              <Plus size={16} />
            </button>
            <input
              ref={fileInput}
              type="file"
              className="composer-file-input"
              tabIndex={-1}
              aria-hidden="true"
              accept=".md,.txt,.pdf,.doc,.docx,.json,.yml,.yaml,.csv,image/*"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) onUploadFile?.(file);
                event.target.value = "";
              }}
            />
            {attachOpen && (
              <div
                className="attach-menu"
                role="menu"
                onMouseLeave={() => setRepoFlyout(false)}
              >
                <button
                  role="menuitem"
                  onClick={() => {
                    closeAttach();
                    if (onUploadFile) fileInput.current?.click();
                    else onAttach?.("file");
                  }}
                >
                  <Paperclip size={14} /> 文档
                </button>
                <div
                  className="attach-submenu-anchor"
                  onMouseEnter={() => {
                    if (!onSelectRepo) return;
                    setRepoFlyout(true);
                    onLoadRepos?.();
                  }}
                >
                  <button
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={repoFlyout}
                    onClick={() => {
                      if (!onSelectRepo) {
                        closeAttach();
                        onAttach?.("code");
                        return;
                      }
                      setRepoFlyout(true);
                      onLoadRepos?.();
                    }}
                  >
                    <GitBranch size={14} /> 代码仓库
                    <ChevronRight size={14} className="attach-chevron" />
                  </button>
                  {repoFlyout && onSelectRepo && (
                    <div className="attach-submenu" role="menu">
                      <div className="attach-submenu-title">选择代码仓库</div>
                      {reposLoading && (
                        <div className="attach-submenu-empty">正在加载仓库…</div>
                      )}
                      {reposError && !reposLoading && (
                        <>
                          <div className="attach-submenu-error">{reposError}</div>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => onLoadRepos?.(true)}
                          >
                            <RefreshCw size={14} /> 重试
                          </button>
                        </>
                      )}
                      {!reposLoading && !reposError && (
                        <>
                          {repos.map((item) => (
                            <button
                              key={item.fullName}
                              type="button"
                              role="menuitem"
                              className={`attach-repo-option ${repo === item.fullName ? "active" : ""}`}
                              title={item.fullName}
                              onClick={() => chooseRepo(item.fullName)}
                            >
                              <span className="repo-name">{item.fullName}</span>
                              <span className="repo-meta">
                                {item.defaultBranch}
                                {item.private ? " · private" : ""}
                              </span>
                            </button>
                          ))}
                          {!repos.length && (
                            <div className="attach-submenu-empty">没有可用仓库</div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          <button
            className="slash"
            title="命令"
            aria-expanded={paletteForced}
            disabled={disabled}
            onClick={() => setPaletteForced((open) => !open)}
          >
            /
          </button>
          <div className="row-menu-wrap">
            <span className="model-pill" title="模型在设置中配置">
              <span className="model-dot">
                <PiLogo />
              </span>
              {model}
            </span>
          </div>
        </div>
        <div className="composer-right">
          <span className={`composer-hint ${running ? "esc-hint" : ""}`}>
            {running ? "Esc 停止" : "/ 查看命令"}
          </span>
          {running ? (
            <button className="send-button stop" onClick={onStop} title="停止">
              <Square size={14} />
            </button>
          ) : (
            <button
              className="send-button"
              disabled={disabled || sendDisabled || !value.trim()}
              onClick={onSend}
              title="发送"
            >
              <ArrowUp size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
