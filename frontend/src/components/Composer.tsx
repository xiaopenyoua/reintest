import { useRef, useState } from "react";
import { ArrowUp, Paperclip, Plus, Square } from "lucide-react";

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
  onAttach?: (kind: "file" | "code" | "issue") => void;
  attachments?: Array<{ id: string; name: string }>;
  onUploadFile?: (file: File) => void;
  onRemoveAttachment?: (id: string) => void;
  autoFocus?: boolean;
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
  autoFocus,
}: ComposerProps) {
  const [attachOpen, setAttachOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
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

  return (
    <div className={`composer ${disabled ? "disabled" : ""}`}>
      {attachments.length > 0 && (
        <div className="composer-attachments">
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
              title="添加文档、代码或 Issue"
              disabled={disabled}
              aria-expanded={attachOpen}
              onClick={() => setAttachOpen((open) => !open)}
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
              <div className="attach-menu" role="menu">
                <button
                  role="menuitem"
                  onClick={() => {
                    setAttachOpen(false);
                    if (onUploadFile) fileInput.current?.click();
                    else onAttach?.("file");
                  }}
                >
                  <Paperclip size={14} /> 文档
                </button>
                <button role="menuitem" onClick={() => { setAttachOpen(false); onAttach?.("code"); }}>
                  代码仓库
                </button>
                <button role="menuitem" onClick={() => { setAttachOpen(false); onAttach?.("issue"); }}>
                  Issue
                </button>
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
            <button
              className="model-pill"
              disabled={disabled}
              aria-expanded={modelOpen}
              onClick={() => setModelOpen((open) => !open)}
            >
              <span className="model-dot">✳</span>
              {model}
              <span className="chevron">⌄</span>
            </button>
            {modelOpen && (
              <div className="row-menu model-menu" role="menu">
                <button role="menuitemradio" aria-checked="true" className="active">
                  <span className="model-dot">✳</span> {model}
                </button>
                <div className="model-menu-note">当前工作区固定使用这个模型。</div>
              </div>
            )}
          </div>
        </div>
        <div className="composer-right">
          <span className="composer-hint">/ 查看命令</span>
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
