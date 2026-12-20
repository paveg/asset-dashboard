import { useCallback, useEffect, useMemo, useState } from "react";

export type ApiState<T> =
  | { status: "loading" }
  | { status: "error"; retry: () => void }
  | { status: "ready"; data: T };

type Request = { path: string; attempt: number };
type Settled<T> = { request: Request; outcome: { ok: true; data: T } | { ok: false } };

// Writes to a config route of the Worker. True when the Worker took it.
export async function putJson(path: string, body: unknown): Promise<boolean> {
  try {
    const response = await fetch(path, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    return response.ok;
  } catch {
    return false;
  }
}

// Reads a GET route of the Worker. The body is trusted to match T, the type
// the route returns. A route may legitimately answer null (no data yet), so
// the state tracks which request settled instead of testing the data. A new
// path or a retry is loading until its own response lands.
export function useApi<T>(path: string, refreshKey?: number): ApiState<T> {
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ path, attempt, refreshKey }), [path, attempt, refreshKey]);
  const [settled, setSettled] = useState<Settled<T> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(request.path, { signal: controller.signal, headers: { Accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`GET ${request.path} answered ${response.status}`);
        const data: T = await response.json();
        setSettled({ request, outcome: { ok: true, data } });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSettled({ request, outcome: { ok: false } });
      });
    return () => controller.abort();
  }, [request]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  if (settled?.request.path !== path || settled.request.attempt !== attempt)
    return { status: "loading" };
  if (!settled.outcome.ok) return { status: "error", retry };
  return { status: "ready", data: settled.outcome.data };
}
