"use client";

import { Send } from "lucide-react";
import { useCallback, useState } from "react";
import { CardsSkeleton, LoadingState } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { Badge, DataTable, PageAction, Section, StatCard } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

export function DailyDigestPanel() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId, stores } = useStoreContext();
  const effectiveStoreId = activeStoreId || stores[0]?.id || undefined;
  const loadDigest = useCallback(
    async (token: string) => {
      const [summary, config, logs] = await Promise.all([
        api.dailyDigest(token, effectiveStoreId),
        api.dailyDigestConfig(token, effectiveStoreId),
        api.dailyDigestLogs(token, effectiveStoreId),
      ]);
      return { summary, config, logs };
    },
    [effectiveStoreId],
  );
  const digest = useApiResource(loadDigest);
  const [sending, setSending] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [enabledDraft, setEnabledDraft] = useState<boolean | null>(null);
  const [intervalDraft, setIntervalDraft] = useState<number | null>(null);
  const [sentNotice, setSentNotice] = useState("");
  const [error, setError] = useState<ApiError | string>("");

  const enabled = enabledDraft ?? digest.data?.config?.enabled ?? false;
  const intervalHours = intervalDraft ?? digest.data?.config?.intervalHours ?? 24;

  async function handleSend() {
    if (!auth?.accessToken || sending) return;
    setSending(true);
    setError("");
    setSentNotice("");
    try {
      const res = await api.sendDailyDigest(auth.accessToken, effectiveStoreId);
      setSentNotice(`${t("dailyDigestSent")} (${res.transport}, webhooks: ${res.webhookDeliveries})`);
      digest.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSending(false);
    }
  }

  async function handleSaveConfig() {
    if (!auth?.accessToken || !effectiveStoreId || savingConfig) return;
    setSavingConfig(true);
    setError("");
    setSentNotice("");
    try {
      await api.updateDailyDigestConfig(auth.accessToken, {
        storeId: effectiveStoreId,
        enabled,
        intervalHours,
      });
      setSentNotice(t("digestConfigSaved"));
      digest.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSavingConfig(false);
    }
  }

  const summaryData = digest.data?.summary;
  const logs = digest.data?.logs ?? [];

  return (
    <Section
      title={t("dailyDigestTitle")}
      aside={
        <PageAction onClick={handleSend} disabled={sending}>
          <Send size={14} aria-hidden="true" /> {sending ? t("loading") : t("sendDailyDigest")}
        </PageAction>
      }
    >
      <div className="space-y-4">
        <RequestErrorNotice error={error || digest.error} />
        {sentNotice ? (
          <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">
            {sentNotice}
          </p>
        ) : null}
        {digest.isLoading && !digest.data ? <LoadingState><CardsSkeleton className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" /></LoadingState> : null}
        {summaryData ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label={t("branchNetSales")} value={formatCurrency(summaryData.summary.netSales)} change={t("salesOrders")} tone="blue" />
            <StatCard label={t("netProfit")} value={formatCurrency(summaryData.summary.netProfit)} change={t("expenses")} tone="emerald" />
            <StatCard label={t("operationalAlerts")} value={String(summaryData.alerts.total)} change={t("lowStock")} tone="amber" />
            <StatCard label={t("cashShifts")} value={String(summaryData.alerts.cashVarianceShifts)} change={t("cashVariance")} tone="amber" />
          </div>
        ) : null}
        {effectiveStoreId ? (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-ui-border bg-surface-muted/40 p-3 text-sm">
            <label className="inline-flex items-center gap-2 font-semibold text-foreground">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabledDraft(e.target.checked)}
              />
              {t("digestScheduleEnabled")}
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-foreground-secondary">
              <span>{t("digestIntervalHours")}</span>
              <input
                type="number"
                min={1}
                max={168}
                value={intervalHours}
                onChange={(e) => setIntervalDraft(Math.max(1, Math.min(168, Number(e.target.value) || 24)))}
                className="h-9 w-20 rounded-md border border-control-border bg-surface px-2 text-xs text-foreground"
              />
            </label>
            <button
              type="button"
              disabled={savingConfig}
              onClick={handleSaveConfig}
              className="h-9 rounded-md border border-control-border bg-surface px-3 text-xs font-semibold text-primary hover:bg-surface-muted disabled:opacity-60"
            >
              {savingConfig ? t("loading") : t("saveChanges")}
            </button>
          </div>
        ) : null}
        {logs.length > 0 ? (
          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-foreground-secondary">
              {t("digestHistoryTitle")}
            </h3>
            <DataTable
              columns={[t("time"), t("status"), t("transport"), t("branchNetSales"), t("netProfit"), t("operationalAlerts")]}
              rows={logs.slice(0, 8).map((log) => [
                formatDateTime(log.createdAt),
                <Badge key="status" tone="emerald">{log.status}</Badge>,
                `${log.transport} (${log.webhookDeliveries})`,
                formatCurrency(log.netSales),
                formatCurrency(log.netProfit),
                log.alertTotal,
              ])}
            />
          </div>
        ) : null}
      </div>
    </Section>
  );
}
