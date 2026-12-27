"use client";

import { useCallback } from "react";
import { CardsSkeleton, LoadingState } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { Section, StatCard } from "@/components/dashboard-ui";
import { useStoreContext } from "@/components/store-context-provider";
import { api, type PaymentMethod } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { paymentMethodLabels } from "@/lib/i18n";
import { useApiResource } from "@/lib/use-api-resource";

export function ExecutivePnlPanel() {
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const load = useCallback(
    (token: string) => api.executiveSummary(token, activeStoreId || undefined),
    [activeStoreId],
  );
  const { data, isLoading } = useApiResource(load);

  if (!data) {
    return isLoading ? <Section title={t("executivePnl")}><LoadingState><CardsSkeleton /></LoadingState></Section> : null;
  }

  const mixEntries = Object.entries(data.paymentMix).filter(([, amount]) => amount !== 0);
  const mixTotal = mixEntries.reduce((sum, [, amount]) => sum + amount, 0) || 1;

  return (
    <Section title={t("executivePnl")}>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label={t("branchNetSales")} value={formatCurrency(data.netSales)} change={t("salesOrders")} tone="blue" />
        <StatCard label={t("branchGrossProfit")} value={formatCurrency(data.grossProfit)} change={t("branchCogs")} tone="emerald" />
        <StatCard label={t("writtenOffStock")} value={formatCurrency(data.stockLosses)} change={t("writtenOffStockNote")} tone="amber" />
        <StatCard label={t("operatingExpenses")} value={formatCurrency(data.operatingExpenses)} change={t("expenses")} tone="amber" />
        <StatCard
          label={t("netProfit")}
          value={formatCurrency(data.netProfit)}
          change={data.netProfit >= 0 ? t("active") : t("inactive")}
          tone={data.netProfit >= 0 ? "emerald" : "amber"}
        />
      </div>
      <p className="mt-3 text-xs text-foreground-secondary">
        {t("salesWithoutTaxNote")} {t("taxCollected")}: {formatCurrency(data.taxCollected)}
      </p>
      {mixEntries.length > 0 ? (
        <div className="mt-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-foreground-secondary">{t("paymentMixTitle")}</h3>
          <p className="text-xs text-foreground-secondary">{t("paymentMixTaxNote")}</p>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            {mixEntries.map(([method, amount]) => {
              const pct = Math.round((amount / mixTotal) * 100);
              return (
                <div key={method} className="rounded-md border border-ui-border bg-surface-muted px-3 py-2 text-xs">
                  <div className="flex items-center justify-between font-semibold">
                    <span>{method in paymentMethodLabels ? t(paymentMethodLabels[method as PaymentMethod]) : method}</span>
                    <span>{pct}%</span>
                  </div>
                  <div className="mt-1 tabular-nums text-foreground-secondary">{formatCurrency(amount)}</div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </Section>
  );
}
