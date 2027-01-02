"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError } from "./api";

export { clearResourceCache } from "./resource-cache";

export function useApiResource<T>(load: (accessToken: string) => Promise<T>, revision?: number | string, retainOnRenewal = false) {
  const { auth, refresh } = useAuth();
  const accessToken = auth?.accessToken;
  const user = auth?.user;
  const scope = retainOnRenewal && user
    ? JSON.stringify([user.id, user.role, user.storeId, user.branchId])
    : undefined;
  const [attempt, setAttempt] = useState(0);
  const lastRefresh = useRef<{ load: typeof load; attempt: number; revision?: number | string } | null>(null);
  const [result, setResult] = useState<{
    load: typeof load;
    accessToken: string;
    scope?: string;
    attempt: number;
    revision: number | string | undefined;
    data: T | null;
    error: Error | null;
  } | null>(null);
  const reload = useCallback(() => setAttempt((current) => current + 1), []);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    const request = { load, accessToken, scope, attempt, revision };

    async function run(token: string): Promise<void> {
      try {
        const data = await load(token);
        if (!cancelled) {
          lastRefresh.current = null;
          setResult({ ...request, data, error: null });
        }
      } catch (failure) {
        if (cancelled) return;
        const refreshedForRequest = lastRefresh.current?.load === load && lastRefresh.current.attempt === attempt && lastRefresh.current.revision === revision;
        if (failure instanceof ApiError && failure.status === 401 && !refreshedForRequest) {
          lastRefresh.current = { load, attempt, revision };
          const refreshed = await refresh().catch(() => null);
          // A new access token starts a new effect, scoped to that session.
          if (cancelled || (refreshed && refreshed.accessToken !== token)) return;
          // Same-second issuance can return an identical JWT. No effect restarts
          // in this case. The marker above bounds the read to one retry.
          if (refreshed) return run(token);
        }
        if (!cancelled) {
          setResult({ ...request, data: null, error: failure instanceof Error ? failure : new Error("Request failed") });
        }
      }
    }

    void run(accessToken);
    return () => { cancelled = true; };
  }, [accessToken, attempt, load, refresh, revision, scope]);

  const current = result && result.load === load && result.accessToken === accessToken && result.attempt === attempt && result.revision === revision ? result : null;
  const previous = result?.load === load &&
    (result.accessToken === accessToken || (scope && result.scope === scope)) ? result : null;
  return { data: current ? current.data : previous?.data ?? null, error: current?.error ?? null, isLoading: Boolean(accessToken && !current), reload };
}
