import { useEffect, useRef, useState } from "react";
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
  argsPlaceholder?: string;
}

interface ComposerProps {
  placeholder: string;
  value?: string;
  disabled?: boolean;
  sendDisabled?: boolean;
  running?: boolean;
  model?: string;
  commands?: SlashCommand[];
  onCommand?: (command: SlashCommand) => void;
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
  repoMenuSignal?: number;
  autoFocus?: boolean;
}

function CodexLogo() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g transform="translate(12 12)">
        {[0, 60, 120, 180, 240, 300].map((angle) => (
          <path
            key={angle}
            transform={`rotate(${angle})`}
            d="M0 -2 C4.6 -2.4 7.4 -5 6.4 -7.6"
          />
        ))}
      </g>
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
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
  onCommand,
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
  repoMenuSignal = 0,
  autoFocus,
}: ComposerProps) {
  const [attachOpen, setAttachOpen] = useState(false);
  const [repoFlyout, setRepoFlyout] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const attachRef = useRef<HTMLDivElement | null>(null);
  const [paletteForced, setPaletteForced] = useState(false);
  const [paletteDismissedValue, setPaletteDismissedValue] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const trimmed = value.trimStart();
  // 菜单只在输入为单个 "/xxx" token 时按前缀匹配；输入含空白或换行时关闭。
  const slashQuery =
    trimmed.startsWith("/") && !/\s/.test(trimmed)
      ? trimmed.slice(1).toLowerCase()
      : null;
  const paletteDismissed =
    paletteDismissedValue !== null && paletteDismissedValue === value;
  const showPalette =
    commands.length > 0 &&
    !paletteDismissed &&
    (paletteForced || slashQuery !== null);
  const paletteItems = showPalette
    ? slashQuery !== null
      ? commands.filter((command) =>
          command.name.toLowerCase().startsWith(slashQuery),
        )
      : commands
    : [];
  const menuOpen = showPalette && paletteItems.length > 0;
  const currentIndex = menuOpen
    ? Math.min(Math.max(activeIndex, 0), paletteItems.length - 1)
    : -1;
  const paletteKey = paletteItems.map((command) => command.name).join(",");
  // 已选中的指令以 chip 形式展示在输入框上方，输入框只编辑其后的参数。
  const activeCommandMatch = /^\/([^\s]+)\s([\s\S]*)$/.exec(value);
  const activeCommand = activeCommandMatch
    ? commands.find(
        (command) =>
          command.name.toLowerCase() ===
          (activeCommandMatch[1] ?? "").toLowerCase(),
      ) ?? null
    : null;
  const textareaValue = activeCommand ? activeCommandMatch?.[2] ?? "" : value;
  const textareaPlaceholder = activeCommand
    ? activeCommand.argsPlaceholder || placeholder
    : placeholder;

  useEffect(() => {
    setActiveIndex(0);
  }, [slashQuery, paletteForced, paletteKey]);

  useEffect(() => {
    if (!menuOpen || currentIndex < 0) return;
    itemRefs.current[currentIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [menuOpen, currentIndex, paletteKey]);

  const chooseCommand = (command: SlashCommand) => {
    setPaletteForced(false);
    setPaletteDismissedValue(value);
    if (onCommand) onCommand(command);
    else onChange?.(command.prompt);
  };

  const togglePalette = () => {
    if (menuOpen || paletteForced) {
      setPaletteForced(false);
      setPaletteDismissedValue(value);
    } else {
      setPaletteForced(true);
      setPaletteDismissedValue(null);
      // 点击 "/" 打开菜单后把焦点交还输入框，保证上下键/回车可选择指令。
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  };

  const closeAttach = () => {
    setAttachOpen(false);
    setRepoFlyout(false);
  };

  const chooseRepo = (fullName: string) => {
    closeAttach();
    onSelectRepo?.(fullName);
  };

  useEffect(() => {
    if (!attachOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (attachRef.current && !attachRef.current.contains(event.target as Node)) {
        closeAttach();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [attachOpen]);

  useEffect(() => {
    if (!repoMenuSignal) return;
    setAttachOpen(true);
    if (!onSelectRepo) return;
    setRepoFlyout(true);
    onLoadRepos?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoMenuSignal]);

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
      {activeCommand && (
        <div className="composer-command-row">
          <span className="composer-command-chip">
            /{activeCommand.name}
            <button
              type="button"
              className="composer-command-remove"
              aria-label={`移除指令 ${activeCommand.name}`}
              onClick={() => {
                onChange?.("");
                requestAnimationFrame(() => textareaRef.current?.focus());
              }}
            >
              ×
            </button>
          </span>
        </div>
      )}
      <textarea
        ref={textareaRef}
        value={textareaValue}
        placeholder={textareaPlaceholder}
        disabled={disabled}
        autoFocus={autoFocus}
        rows={1}
        onChange={(event) => {
          if (paletteDismissedValue !== null) setPaletteDismissedValue(null);
          if (activeCommand) {
            onChange?.(`/${activeCommand.name} ${event.target.value}`);
            return;
          }
          onChange?.(event.target.value);
        }}
        onKeyDown={(event) => {
          // 中文输入法组合态下不拦截按键，避免误选指令或提前发送。
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === "Escape" && (menuOpen || paletteForced)) {
            event.preventDefault();
            event.stopPropagation();
            setPaletteForced(false);
            setPaletteDismissedValue(value);
            return;
          }
          if (menuOpen) {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActiveIndex((currentIndex + 1) % paletteItems.length);
              return;
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setActiveIndex(
                (currentIndex - 1 + paletteItems.length) % paletteItems.length,
              );
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              const command = paletteItems[currentIndex];
              if (command) chooseCommand(command);
              return;
            }
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (!sendDisabled && value.trim()) onSend?.();
          }
        }}
      />
      {menuOpen && (
        <div className="slash-palette" role="menu">
          {paletteItems.map((command, index) => (
            <button
              key={command.name}
              ref={(node) => {
                itemRefs.current[index] = node;
              }}
              type="button"
              role="menuitem"
              aria-selected={index === currentIndex}
              className={`slash-item ${index === currentIndex ? "active" : ""}`}
              onMouseEnter={() => setActiveIndex(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => chooseCommand(command)}
            >
              <span className="slash-name">/{command.name}</span>
              <span className="slash-desc">{command.description}</span>
            </button>
          ))}
        </div>
      )}
      <div className="composer-row">
        <div className="composer-left">
          <div className="composer-attach" ref={attachRef}>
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
              accept=".md,.txt,.pdf,.doc,.docx,.json,.yml,.yaml,.csv,.png,.jpg,.jpeg,.gif,.webp,.svg"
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
                  onMouseEnter={() => setRepoFlyout(false)}
                  onClick={() => {
                    closeAttach();
                    if (onUploadFile) fileInput.current?.click();
                    else onAttach?.("file");
                  }}
                >
                  <Paperclip size={14} /> 文档
                </button>
                <div
                  className={`attach-submenu-anchor ${repoFlyout ? "open" : ""}`}
                  onMouseEnter={() => {
                    if (!onSelectRepo) return;
                    setRepoFlyout(true);
                    onLoadRepos?.();
                  }}
                  onMouseLeave={() => setRepoFlyout(false)}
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
            aria-expanded={menuOpen || paletteForced}
            disabled={disabled}
            onClick={togglePalette}
          >
            /
          </button>
          <div className="row-menu-wrap">
            <span className="model-pill" title="模型在设置中配置">
              <span className="model-dot">
                <CodexLogo />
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
