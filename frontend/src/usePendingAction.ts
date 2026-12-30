import { useCallback, useEffect, useRef, useState } from "react";
import type { PendingActionSummary, ProjectSummary, SessionEvent } from "@reintest/shared";
import { authFetch } from "./keycloak";
import { cleanOverrides, type AnswerPayload, type ConfirmOverrides, type SecretPayload } from "./pending";

export interface ApiPendingAction extends PendingActionSummary {
  version?: number;
  projectId?: string;
  toolCallId?: string;
}

export interface PendingConfirmResponse {
  pendingAction: ApiPendingAction;
  project: ProjectSummary;
  environment: { id: string; name: string; baseUrl: string };
  resumed: boolean;
}

export interface PendingRejectResponse {
  pendingAction: ApiPendingAction;
  resumed: boolean;
}

export interface PendingAnswerResponse {
  pendingAction: ApiPendingAction;
  resumed: boolean;
}

export interface PendingActionState {
  pending: ApiPendingAction | null;
  loading: boolean;
  busy: boolean;
  resuming: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  confirm: (overrides?: ConfirmOverrides) => Promise<PendingConfirmResponse | null>;
  reject: (reason?: string) => Promise<PendingRejectResponse | null>;
  answer: (payload: AnswerPayload) => Promise<PendingAnswerResponse | null>;
  submitSecret: (payload: SecretPayload) => Promise<PendingAnswerResponse | null>;
}

const RESUME_SAFETY_TIMEOUT_MS = 60_000;

/**
 * Loads the single proposed pending action for a session and exposes the
 * confirm / reject / answer transitions. This is the refresh/recovery source:
 * mounting the hook renders the same card without prompting the agent.
 */
export function usePendingAction(
  sessionId: string | undefined,
  events: SessionEvent[],
): PendingActionState {
  const [pending, setPending] = useState<ApiPendingAction | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lastTriggerRef = useRef(0);
  const resumeBaselineRef = useRef(0);
  const eventsRef = useRef<SessionEvent[]>(events);

  useEffect(() => {
    eventsRef.current = events;
  }, [events]);

  const load = useCallback(async () => {
    if (!sessionId) {
      setPending(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const response = await authFetch(
        `/api/v1/sessions/${sessionId}/pending-actions?status=proposed`,
      );
      if (!response.ok) {
        throw new Error(`加载等待卡片失败: ${response.status}`);
      }
      const data = (await response.json()) as { pendingActions?: ApiPendingAction[] };
      setPending(data.pendingActions?.[0] ?? null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    lastTriggerRef.current = 0;
    setResuming(false);
    if (sessionId) {
      void load();
    } else {
      setPending(null);
    }
  }, [sessionId, load]);

  // Refresh when the agent settles into a gated state or emits a new card.
  useEffect(() => {
    if (!sessionId) return;
    let trigger = 0;
    for (const event of events) {
      if (event.type === "pending_created") {
        trigger = Math.max(trigger, event.seq);
      }
      if (event.type === "run_finished") {
        const payload = event.payload as Record<string, unknown>;
        if (payload.stopReason === "requires_action") {
          trigger = Math.max(trigger, event.seq);
        }
      }
    }
    if (trigger > lastTriggerRef.current) {
      lastTriggerRef.current = trigger;
      void load();
    }
  }, [events, sessionId, load]);

  // Unlock the composer once the resumed agent turn has settled.
  useEffect(() => {
    if (!resuming) return;
    const settled = events.some(
      (event) =>
        event.seq > resumeBaselineRef.current &&
        (event.type === "run_finished" || event.type === "pending_created"),
    );
    if (settled) setResuming(false);
  }, [events, resuming]);

  useEffect(() => {
    if (!resuming) return;
    const timer = window.setTimeout(() => setResuming(false), RESUME_SAFETY_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [resuming]);

  const refreshOne = useCallback(async (id: string) => {
    const response = await authFetch(`/api/v1/pending-actions/${id}`);
    if (!response.ok) return;
    const data = (await response.json()) as ApiPendingAction;
    setPending(data);
  }, []);

  const runAction = useCallback(
    async <T,>(id: string, action: string, body: unknown, label: string): Promise<T | null> => {
      const baseline = eventsRef.current.reduce((max, event) => Math.max(max, event.seq), 0);
      setBusy(true);
      setError(null);
      try {
        const response = await authFetch(`/api/v1/pending-actions/${id}/${action}`, {
          method: "POST",
          headers: { "Idempotency-Key": id },
          body: JSON.stringify(body ?? {}),
        });
        if (response.status === 409) {
          await refreshOne(id);
          setError("这张卡片已不在等待中，下面显示的是最新状态。");
          return null;
        }
        if (!response.ok) {
          const payload = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          setError(
            payload.error === "username_required"
              ? "请填写测试账号用户名。"
              : payload.error === "environment_required"
                ? "当前会话还没有测试环境，请先创建项目/环境。"
                : `${label}失败 (${response.status})`,
          );
          return null;
        }
        const data = (await response.json()) as T;
        setPending((current) => (current?.id === id ? null : current));
        if ((data as { resumed?: boolean } | null)?.resumed === true) {
          resumeBaselineRef.current = baseline;
          setResuming(true);
        }
        void load();
        return data;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [load, refreshOne],
  );

  const confirm = useCallback(
    async (overrides: ConfirmOverrides = {}) => {
      if (!pending) return null;
      const cleaned = cleanOverrides(overrides);
      const body = Object.keys(cleaned).length > 0 ? { overrides: cleaned } : {};
      return runAction<PendingConfirmResponse>(pending.id, "confirm", body, "创建项目");
    },
    [pending, runAction],
  );

  const reject = useCallback(
    async (reason?: string) => {
      if (!pending) return null;
      return runAction<PendingRejectResponse>(
        pending.id,
        "reject",
        reason ? { reason } : {},
        "拒绝卡片",
      );
    },
    [pending, runAction],
  );

  const answer = useCallback(
    async (payload: AnswerPayload) => {
      if (!pending) return null;
      return runAction<PendingAnswerResponse>(pending.id, "answer", payload, "提交回答");
    },
    [pending, runAction],
  );

  const submitSecret = useCallback(
    async (payload: SecretPayload) => {
      if (!pending) return null;
      return runAction<PendingAnswerResponse>(
        pending.id,
        "secret",
        {
          password: payload.password,
          ...(payload.username?.trim() ? { username: payload.username.trim() } : {}),
          ...(payload.loginUrl?.trim() ? { loginUrl: payload.loginUrl.trim() } : {}),
          ...(payload.role?.trim() ? { role: payload.role.trim() } : {}),
          ...(payload.environmentId?.trim()
            ? { environmentId: payload.environmentId.trim() }
            : {}),
          ...(payload.environmentName?.trim()
            ? { environmentName: payload.environmentName.trim() }
            : {}),
        },
        "保存凭据",
      );
    },
    [pending, runAction],
  );

  return {
    pending,
    loading,
    busy,
    resuming,
    error,
    refresh: load,
    confirm,
    reject,
    answer,
    submitSecret,
  };
}
