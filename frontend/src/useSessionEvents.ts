import { useEffect, useState } from "react";
import type { SessionEvent } from "@reintest/shared";
import { authFetch } from "./keycloak";

const RECONNECT_DELAY_MS = 1_500;

export function useSessionEvents(sessionId: string | undefined): SessionEvent[] {
  const [events, setEvents] = useState<SessionEvent[]>([]);

  useEffect(() => {
    if (!sessionId) {
      setEvents([]);
      return;
    }

    const controller = new AbortController();
    setEvents([]);
    let cancelled = false;
    let cursor = 0;

    const run = async () => {
      while (!cancelled) {
        try {
          // Resume from the last seq we rendered so a reconnect does not replay
          // the whole session or drop events emitted while offline.
          const response = await authFetch(
            `/api/v1/sessions/${sessionId}/events?since=${cursor}`,
            { signal: controller.signal, headers: { Accept: "text/event-stream" } },
          );
          if (!response.ok || !response.body) {
            throw new Error(`event stream ${response.status}`);
          }

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          while (!cancelled) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            let boundary = buffer.indexOf("\n\n");
            while (boundary >= 0) {
              const block = buffer.slice(0, boundary);
              buffer = buffer.slice(boundary + 2);
              boundary = buffer.indexOf("\n\n");

              const data = block
                .split("\n")
                .filter((line) => line.startsWith("data: "))
                .map((line) => line.slice(6))
                .join("\n");
              if (!data) continue;

              try {
                const event = JSON.parse(data) as SessionEvent;
                cursor = Math.max(cursor, event.seq);
                setEvents((previous) => {
                  if (previous.some((item) => item.seq === event.seq)) return previous;
                  return [...previous, event].sort((a, b) => a.seq - b.seq);
                });
              } catch {
                // Ignore malformed keepalive/partial frames.
              }
            }
          }
        } catch (error) {
          if (controller.signal.aborted || cancelled) break;
          console.warn("[reintest] session event stream ended", error);
        }

        if (cancelled) break;
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, RECONNECT_DELAY_MS);
        });
      }
    };

    void run();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [sessionId]);

  return events;
}
