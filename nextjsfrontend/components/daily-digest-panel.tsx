"use client";

import { Send } from "lucide-react";
import { useCallback, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { PageAction, Section, StatCard } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

export function DailyDigestPanel() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const loadDigest = useCallback(
    (token: string) => api.dailyDigest(token, activeStoreId || undefined),
    [activeStoreId],
  );
  const digest = useApiResource(loadDigest);
  const [sending, setSending] = useState(false);
  const [sentNotice, setSentNotice] = useState("");
  const [error, setError] = useState<ApiError | string>("");

  async function handleSend() {
    if (!auth?.accessToken || sending) return;
    setSending(true);
    setError("");
    setSentNotice("");
    try {
      const res = await api.sendDailyDigest(auth.accessToken, activeStoreId || undefined);
      setSentNotice(`${t("dailyDigestSent")} (${res.transport}, webhooks: ${res.webhookDeliveries})`);
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSending(false);
    }
  }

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
        {digest.data ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label={t("branchNetSales")} value={formatCurrency(digest.data.summary.netSales)} change={t("salesOrders")} tone="blue" />
            <StatCard label={t("netProfit")} value={formatCurrency(digest.data.summary.netProfit)} change={t("expenses")} tone="emerald" />
            <StatCard label={t("operationalAlerts")} value={String(digest.data.alerts.total)} change={t("lowStock")} tone="amber" />
            <StatCard label={t("cashShifts")} value={String(digest.data.alerts.cashVarianceShifts)} change="Variance" tone="amber" />
          </div>
        ) : null}
      </div>
    </Section>
  );
}
