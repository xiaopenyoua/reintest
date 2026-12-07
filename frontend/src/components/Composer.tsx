import { ArrowUp, Plus } from "lucide-react";

interface ComposerProps {
  placeholder: string;
  value?: string;
  disabled?: boolean;
  model?: string;
  onChange?: (value: string) => void;
  onSend?: () => void;
  autoFocus?: boolean;
}

export function Composer({
  placeholder,
  value = "",
  disabled = false,
  model = "Claude Opus 5.5",
  onChange,
  onSend,
  autoFocus,
}: ComposerProps) {
  return (
    <div className={`composer ${disabled ? "disabled" : ""}`}>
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
            if (value.trim()) onSend?.();
          }
        }}
      />
      <div className="composer-row">
        <div className="composer-left">
          <button className="composer-icon" title="Add documents, code or an issue" disabled={disabled}>
            <Plus size={16} />
          </button>
          <span className="slash">/</span>
          <button className="model-pill" disabled={disabled}>
            <span className="model-dot">✳</span>
            {model}
            <span className="chevron">⌄</span>
          </button>
        </div>
        <div className="composer-right">
          <span className="composer-hint">/ for commands</span>
          <button
            className="send-button"
            disabled={disabled || !value.trim()}
            onClick={onSend}
            title="Send"
          >
            <ArrowUp size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
