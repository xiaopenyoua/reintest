import { useEffect, useState } from "react";

export interface EnvironmentOption {
  id?: string;
  name: string;
  baseUrl: string;
}

export interface EnvironmentDialogProps {
  title: string;
  environments: EnvironmentOption[];
  initialId?: string;
  onConfirm: (environmentId: string) => void;
  onCancel: () => void;
}

export function EnvironmentDialog({
  title,
  environments,
  initialId,
  onConfirm,
  onCancel,
}: EnvironmentDialogProps) {
  const [selected, setSelected] = useState(
    initialId && environments.some((item) => item.id === initialId)
      ? initialId
      : (environments[0]?.id ?? ""),
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div
        className="confirm-dialog environment-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="environment-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="confirm-dialog-body">
          <strong id="environment-dialog-title">{title}</strong>
          <p>请选择本次运行使用的环境。Agent 会读取该环境的地址、变量和测试账号。</p>
          <div className="environment-options">
            {environments.map((environment) => {
              const disabled = !environment.id;
              return (
                <label
                  key={environment.id ?? environment.name}
                  className={`environment-option ${
                    selected === environment.id ? "selected" : ""
                  }`}
                >
                  <input
                    type="radio"
                    name="run-environment"
                    value={environment.id ?? ""}
                    checked={selected === environment.id}
                    disabled={disabled}
                    onChange={() => setSelected(environment.id ?? "")}
                  />
                  <span className="environment-option-text">
                    <strong>{environment.name}</strong>
                    <span>{environment.baseUrl || "未配置地址"}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="confirm-dialog-actions">
          <button type="button" className="secondary-button" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!selected}
            onClick={() => selected && onConfirm(selected)}
          >
            使用该环境运行
          </button>
        </div>
      </div>
    </div>
  );
}
