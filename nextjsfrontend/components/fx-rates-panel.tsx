"use client";

import { useCallback, useState, type FormEvent } from "react";
import { CardsSkeleton, LoadingState, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { DataTable, Field, PageAction, Section, StatCard } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError } from "@/lib/api";
import { useApiResource } from "@/lib/use-api-resource";

export function FxRatesPanel() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const [baseCurrency, setBaseCurrency] = useState("USD");
  const [quoteCurrency, setQuoteCurrency] = useState("THB");
  const [rateValue, setRateValue] = useState("34.50");
  const [reportCurrency, setReportCurrency] = useState("USD");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | string>("");

  const loadData = useCallback(
    async (token: string) => {
      const [rates, pnl] = await Promise.all([
        api.fxRates(token),
        api.consolidatedPnl(token, reportCurrency),
      ]);
      return { rates, pnl };
    },
    [reportCurrency],
  );
  const resource = useApiResource(loadData);

  async function saveRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || saving) return;
    setSaving(true);
    setError("");
    try {
      await api.upsertFxRate(auth.accessToken, {
        baseCurrency: baseCurrency.trim().toUpperCase(),
        quoteCurrency: quoteCurrency.trim().toUpperCase(),
        rate: Number(rateValue),
      });
      resource.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  const pnl = resource.data?.pnl;
  const rates = resource.data?.rates ?? [];

  return (
    <div className="space-y-6">
      <Section title={t("fxRatesTitle")}>
        <RequestErrorNotice error={error || resource.error} className="mb-3" />
        <form onSubmit={saveRate} className="mb-4 grid gap-3 sm:grid-cols-4 sm:items-end">
          <Field
            label={t("baseCurrency")}
            value={baseCurrency}
            onChange={(e) => setBaseCurrency(e.target.value.toUpperCase())}
            required
          />
          <Field
            label={t("quoteCurrency")}
            value={quoteCurrency}
            onChange={(e) => setQuoteCurrency(e.target.value.toUpperCase())}
            required
          />
          <Field
            label={t("exchangeRate")}
            type="number"
            step="0.000001"
            min="0.000001"
            value={rateValue}
            onChange={(e) => setRateValue(e.target.value)}
            required
          />
          <PageAction type="submit" disabled={saving}>
            {saving ? t("loading") : t("saveChanges")}
          </PageAction>
        </form>
        {resource.isLoading && !resource.data ? <LoadingState><TableSkeleton columns={2} rows={3} /></LoadingState> : null}
        {rates.length > 0 ? (
          <DataTable
            columns={[t("currencyPair"), t("exchangeRate")]}
            rows={rates.map((r) => [`${r.baseCurrency} / ${r.quoteCurrency}`, Number(r.rate).toFixed(4)])}
          />
        ) : null}
      </Section>

      <Section
        title={`${t("consolidatedPnlTitle")} (${reportCurrency})`}
        aside={
          <select
            aria-label={t("baseCurrency")}
            value={reportCurrency}
            onChange={(e) => setReportCurrency(e.target.value)}
            className="h-9 rounded-md border border-control-border bg-surface px-2.5 text-xs font-semibold text-foreground"
          >
            {["USD", "THB", "EUR"].map((cur) => (
              <option key={cur} value={cur}>
                {cur}
              </option>
            ))}
          </select>
        }
      >
        {resource.isLoading && !pnl ? <LoadingState><CardsSkeleton className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" /></LoadingState> : null}
        {pnl ? (
          <div className="space-y-4">
            <p className="text-xs text-foreground-secondary">{t("salesWithoutTaxNote")}</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard label={t("branchNetSales")} value={`${pnl.totals.netSales.toFixed(2)} ${pnl.baseCurrency}`} change={t("salesOrders")} tone="blue" />
              <StatCard label={t("branchGrossProfit")} value={`${pnl.totals.grossProfit.toFixed(2)} ${pnl.baseCurrency}`} change={t("branchCogs")} tone="emerald" />
              <StatCard label={t("writtenOffStock")} value={`${pnl.totals.stockLosses.toFixed(2)} ${pnl.baseCurrency}`} change={t("writtenOffStockNote")} tone="amber" />
              <StatCard label={t("expenses")} value={`${pnl.totals.operatingExpenses.toFixed(2)} ${pnl.baseCurrency}`} change={t("expenses")} tone="amber" />
              <StatCard label={t("netProfit")} value={`${pnl.totals.netProfit.toFixed(2)} ${pnl.baseCurrency}`} change={pnl.baseCurrency} tone="emerald" />
            </div>
            {pnl.stores.length > 0 ? (
              <DataTable
                columns={[t("customerStore"), t("currency"), t("exchangeRate"), t("branchNetSales"), t("netProfit")]}
                rows={pnl.stores.map((row) => [
                  row.storeName,
                  row.storeCurrency,
                  row.missingRate ? `1.0000 (${t("missingRate")})` : row.rateApplied.toFixed(4),
                  `${row.netSales.toFixed(2)} ${pnl.baseCurrency}`,
                  `${row.netProfit.toFixed(2)} ${pnl.baseCurrency}`,
                ])}
              />
            ) : null}
          </div>
        ) : null}
      </Section>
    </div>
  );
}
