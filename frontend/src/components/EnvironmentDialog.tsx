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
    <div className="environment-popover-layer" onClick={onCancel}>
      <div
        className="environment-popover"
        role="dialog"
        aria-modal="true"
        aria-labelledby="environment-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="environment-popover-label" id="environment-dialog-title">
          <span className="environment-popover-globe">◎</span>
          <span>Environment:</span>
          <select
            className="environment-popover-select"
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            {environments.map((environment) => (
              <option key={environment.id ?? environment.name} value={environment.id ?? ""}>
                {environment.name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="environment-popover-run"
          disabled={!selected}
          onClick={() => selected && onConfirm(selected)}
        >
          {title}
        </button>
      </div>
    </div>
  );
}
