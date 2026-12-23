"use client";

import { Activity, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import { CardsSkeleton, LoadingState } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { Badge, DataTable, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

export function SystemHealthPanel() {
  const { auth } = useAuth();
  const { t } = usePreferences();

  const loadHealth = useCallback((token: string) => api.systemHealth(token), []);
  const health = useApiResource(loadHealth);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");

  const snapshot = health.data;
  const hits = snapshot?.cache?.hits ?? 0;
  const misses = snapshot?.cache?.misses ?? 0;
  const hitRate = hits + misses > 0 ? Math.round((hits / (hits + misses)) * 100) : 0;

  async function runAction(action: (token: string) => Promise<unknown>) {
    if (!auth?.accessToken || busy) return;
    setBusy(true);
    setError("");
    try {
      await action(auth.accessToken);
      health.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title={t("systemHealthTitle")}
      aside={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction((token) => api.clearBackendCache(token))}
            className="rounded-md border border-ui-border bg-surface px-2.5 py-1 text-xs font-semibold text-foreground-secondary hover:bg-surface-muted disabled:opacity-50"
          >
            {t("clearCache")}
          </button>
          <button
            type="button"
            disabled={health.isLoading}
            onClick={health.reload}
            className="inline-flex items-center gap-1 rounded-md border border-ui-border bg-surface px-2.5 py-1 text-xs font-semibold text-primary hover:bg-surface-muted disabled:opacity-50"
          >
            <RefreshCw size={12} aria-hidden="true" /> {t("retry")}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <RequestErrorNotice error={error || health.error} />

        {health.isLoading && !snapshot ? <LoadingState><CardsSkeleton className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" /></LoadingState> : null}
        {snapshot ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-md border border-ui-border bg-surface-muted p-3">
              <div className="text-xs font-semibold text-foreground-secondary">{t("dbLatency")}</div>
              <div className="mt-1 flex items-center gap-2 text-lg font-bold tabular-nums">
                {snapshot.responseTimeMs} ms
                <Badge tone="emerald">{snapshot.database.toUpperCase()}</Badge>
              </div>
            </div>
            <div className="rounded-md border border-ui-border bg-surface-muted p-3">
              <div className="text-xs font-semibold text-foreground-secondary">{t("memoryUsage")}</div>
              <div className="mt-1 flex items-center gap-2 text-lg font-bold tabular-nums">
                {snapshot.memoryRssMb} MB
                <Badge tone={snapshot.redisConfigured ? "blue" : "slate"}>
                  {snapshot.redisConfigured ? "Redis" : "Memory"}
                </Badge>
              </div>
            </div>
            <div className="rounded-md border border-ui-border bg-surface-muted p-3">
              <div className="text-xs font-semibold text-foreground-secondary">{t("cacheHitRate")}</div>
              <div className="mt-1 text-lg font-bold tabular-nums">
                {hitRate}% <span className="text-xs font-normal text-foreground-secondary">({t("cacheKeys").replace("{count}", String(snapshot.cache?.size ?? 0))})</span>
              </div>
            </div>
            <div className="rounded-md border border-ui-border bg-surface-muted p-3">
              <div className="text-xs font-semibold text-foreground-secondary">{t("queueStats")}</div>
              <div className="mt-1 flex items-center gap-2 text-sm font-bold tabular-nums">
                <span>{t("queueWaiting")}: {snapshot.queue?.queued ?? 0}</span>
                <span>{t("queueDone")}: {snapshot.queue?.completed ?? 0}</span>
                <Badge tone={(snapshot.queue?.deadLetters ?? 0) > 0 ? "rose" : "emerald"}>
                  {t("queueFailed")}: {snapshot.queue?.deadLetters ?? 0}
                </Badge>
              </div>
            </div>
          </div>
        ) : null}

        {snapshot && snapshot.deadLetters.length > 0 ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-danger">
                <Activity size={14} aria-hidden="true" /> {t("failedJobs")} ({snapshot.deadLetters.length})
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction((token) => api.clearDlq(token))}
                className="inline-flex items-center gap-1 text-xs font-semibold text-danger hover:underline disabled:opacity-50"
              >
                <Trash2 size={12} aria-hidden="true" /> {t("clearDlq")}
              </button>
            </div>
            <DataTable
              stackOnMobile
              columns={[t("name"), t("errorMessage"), t("attempts"), t("time"), t("actions")]}
              rows={snapshot.deadLetters.map((job) => [
                <span key="name" className="font-mono text-xs">{job.name}</span>,
                <span key="err" className="text-xs text-danger">{job.error}</span>,
                job.attempts,
                <span key="at" className="whitespace-nowrap text-xs">{formatDateTime(job.failedAt)}</span>,
                <button
                  key="retry"
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction((token) => api.retryDlqJob(token, job.id))}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-primary hover:underline disabled:opacity-50"
                >
                  <RefreshCw size={12} aria-hidden="true" /> {t("retry")}
                </button>,
              ])}
            />
          </div>
        ) : snapshot ? (
          <p className="text-xs text-foreground-secondary">{t("noDeadLetters")}</p>
        ) : null}
      </div>
    </Section>
  );
}
