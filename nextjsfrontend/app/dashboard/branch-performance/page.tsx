"use client";

import { Download } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { ChartSkeleton, LoadingState, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { DashboardShell } from "@/components/dashboard-shell";
import { SalesTrendsPanel } from "@/components/sales-trends-panel";
import { StaffLeaderboardPanel } from "@/components/staff-leaderboard-panel";
import { TaxReportPanel } from "@/components/tax-report-panel";
import { Badge, DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { api, type BranchPerformanceQuery, type BranchPerformanceRow } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency, formatYmdInTimeZone } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { recentDates, reportUrl, validReport } from "@/lib/trend-visuals";
import { useSearchParams } from "next/navigation";
import { useApiResource } from "@/lib/use-api-resource";

const fieldClass =
  "mt-1 h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";

function currentMonth(timeZone: string): BranchPerformanceQuery {
  const endDate = formatYmdInTimeZone(Date.now(), timeZone);
  return { startDate: `${endDate.slice(0, 7)}-01`, endDate, storeId: "" };
}

export default function BranchPerformancePage() {
  const params = useSearchParams();
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { timezone, activeStoreId } = useStoreContext();
  const stores = useApiResource(api.stores);
  const [now] = useState(() => Date.now());
  if (!auth || !stores.data) return <DashboardShell title={t("branchPerformance")} description={t("branchPerformanceDescription")}>
    {stores.error ? <button onClick={stores.reload}>{t("retry")}</button> : <LoadingState><ChartSkeleton /></LoadingState>}
  </DashboardShell>;
  const allowed = stores.data.filter(store => !auth.user.storeId || store.id === auth.user.storeId);
  const storeId = params.get("storeId") ?? "";
  const zone = allowed.find(store => store.id === storeId)?.timezone || timezone;
  if (!validReport(new URLSearchParams(params.toString()), allowed.map(store => store.id), formatYmdInTimeZone(now, zone))) {
    return <DashboardShell title={t("branchPerformance")} description={t("branchPerformanceDescription")}>
      <p role="alert">{t("invalidReport")}</p>
      <PageAction onClick={() => window.history.replaceState(null, "", window.location.pathname)}>{t("reportReset")}</PageAction>
    </DashboardShell>;
  }
  const startDate = params.get("startDate");
  const endDate = params.get("endDate");
  const initial = startDate && endDate ? { startDate, endDate, storeId } : currentMonth(timezone);
  const active = allowed.find(s => s.id === activeStoreId)?.id || auth.user.storeId || allowed[0]?.id || "";
  return <Report key={[auth.user.id, auth.user.role, active, storeId || active, initial.startDate, initial.endDate].join(":")}
    initial={initial} stores={allowed} activeStoreId={active} metric={params.get("metric") ?? "net"} />;
}

function Report({ initial, stores, activeStoreId, metric }: {
  initial: BranchPerformanceQuery; stores: { id: string; name: string; timezone?: string }[];
  activeStoreId: string; metric: string;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { timezone } = useStoreContext();
  const [openedAt] = useState(() => Date.now());
  const [fields, setFields] = useState(initial);
  const storeZone = stores.find(store => store.id === fields.storeId)?.timezone || timezone;
  const today = formatYmdInTimeZone(openedAt, storeZone);
  const [range] = useState(initial);
  const invalid = !fields.startDate || !fields.endDate || fields.startDate > fields.endDate || fields.endDate > today;
  const modified =
    fields.startDate !== range.startDate ||
    fields.endDate !== range.endDate ||
    fields.storeId !== range.storeId;
  const load = useCallback(
    (token: string) => api.branchPerformance(token, { ...range, storeId: range.storeId || activeStoreId || undefined }),
    [range, activeStoreId],
  );
  const report = useApiResource(load);
  const branches = report.data?.branches ?? [];

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invalid && modified) window.history.pushState(null, "", reportUrl({ ...fields, storeId: fields.storeId || activeStoreId }, metric));
  }

  function exportCsv() {
    downloadCsv(`storepilot-branch-performance-${range.startDate}-${range.endDate}.csv`, [
      [t("branch"), t("stores"), "Gross Sales", "Refunds", "Net Sales", "Net Sales Tax", "COGS", "Gross Profit", "Margin %", "Stock Losses", "Operating Expenses", "Net Profit", "Completed Orders"],
      ...branches.map((row) => [
        row.name,
        row.storeName,
        row.grossSales,
        row.refunds,
        row.netSales,
        row.taxCollected ?? "0.00",
        row.cogs ?? "0.00",
        row.grossProfit ?? "0.00",
        row.grossMarginPct ?? "0.00",
        row.stockLosses ?? "0.00",
        row.operatingExpenses ?? "0.00",
        row.netProfit ?? "0.00",
        row.completedOrders,
      ]),
    ]);
  }

  return (
    <DashboardShell
      title={t("branchPerformance")}
      description={t("branchPerformanceDescription")}
      action={
        <PageAction onClick={exportCsv} disabled={!branches.length}>
          <Download size={16} aria-hidden="true" /> {t("exportCsv")}
        </PageAction>
      }
    >
      <div className="space-y-6">
        <Section title={t("branchReportPeriod")}>
          <form onSubmit={apply} aria-label={t("branchReportPeriod")} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {([7, 30, 90] as const).map((days, index) => {
                const dates = recentDates(today, days);
                const active = fields.startDate === dates.startDate && fields.endDate === today;
                return <button key={days} type="button" aria-pressed={active}
                  className="min-h-10 rounded-md border border-control-border px-3 text-sm font-semibold hover:bg-surface-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                  onClick={() => setFields({ ...fields, ...dates })}>
                  {t((["trendWeek", "trendMonth", "trendQuarter"] as const)[index])}
                </button>;
              })}
            </div>
            <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
              <label className="min-w-0 text-sm font-semibold">
                {t("reportStartDate")}
                <input
                  type="date"
                  className={fieldClass}
                  value={fields.startDate}
                  max={today}
                  onChange={(event) =>
                    setFields((current) => ({ ...current, startDate: event.target.value }))
                  }
                  required
                />
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {t("reportEndDate")}
                <input
                  type="date"
                  className={fieldClass}
                  value={fields.endDate}
                  max={today}
                  onChange={(event) => setFields((current) => ({ ...current, endDate: event.target.value }))}
                  required
                />
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {t("customerStore")}
                <select
                  className={fieldClass}
                  value={fields.storeId}
                  onChange={(event) => setFields((current) => ({ ...current, storeId: event.target.value }))}
                >
                  <option value="">{t("allCustomerStores")}</option>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              </label>
              <PageAction type="submit" disabled={invalid || !modified}>
                {t("branchReportApply")}
              </PageAction>
            </div>
            <p className="text-sm text-foreground-secondary">
              {t("branchReportBangkok")} ({storeZone})
            </p>
            {fields.startDate && fields.endDate && invalid ? (
              <p role="alert" className="text-sm text-danger">
                {t("reportInvalidDates")}
              </p>
            ) : null}
          </form>
        </Section>

        {canManage(auth?.user.role) ? (
          <SalesTrendsPanel range={range} storeId={range.storeId || activeStoreId || auth?.user.storeId || ""} />
        ) : null}

        <div aria-busy={report.isLoading}>
          <ResourceState
            skeleton={<div className="space-y-6"><ChartSkeleton /><TableSkeleton columns={6} stackOnMobile /></div>}
            isLoading={report.isLoading}
            error={report.error}
            isEmpty={!branches.length}
            emptyTitle={t("branchNoResults")}
            emptyDescription={t("branchNoResultsDescription")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("forbiddenDescription")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={report.reload}
          >
            <div className="space-y-6">
              <Section
                title={t("branchSalesComparison")}
                aside={
                  <span className="text-xs text-foreground-secondary">
                    {range.startDate} – {range.endDate}
                  </span>
                }
              >
                <NetSalesChart branches={branches} />
              </Section>
              <Section title={t("branchComparison")}>
                <p className="mb-4 text-sm text-foreground-secondary">{t("salesWithoutTaxNote")}</p>
                <DataTable
                  stackOnMobile
                  columns={[
                    t("branch"),
                    t("branchNetSales"),
                    t("branchCogs"),
                    t("branchGrossProfit"),
                    t("branchGrossMargin"),
                    t("writtenOffStock"),
                    t("operatingExpenses"),
                    t("netProfit"),
                    t("branchCompletedOrders"),
                    t("branchGrossSales"),
                    t("branchRefunds"),
                    t("branchCancellations"),
                    t("branchStockAtEnd"),
                  ]}
                  rows={branches.map((branch) => [
                    <div key="branch" className="min-w-0">
                      <p className="wrap-anywhere font-bold">{branch.name}</p>
                      <p className="mt-0.5 text-xs text-foreground-secondary">{branch.storeName}</p>
                      {branch.archivedAt ? (
                        <span className="mt-1 inline-block">
                          <Badge>{t("archived")}</Badge>
                        </span>
                      ) : null}
                    </div>,
                    <span
                      key="net"
                      className={`whitespace-nowrap font-bold ${Number(branch.netSales) < 0 ? "text-danger" : "text-foreground"}`}
                    >
                      {formatCurrency(branch.netSales)}
                    </span>,
                    formatCurrency(branch.cogs ?? 0),
                    <span
                      key="gp"
                      className={`whitespace-nowrap font-semibold ${Number(branch.grossProfit ?? 0) < 0 ? "text-danger" : "text-success"}`}
                    >
                      {formatCurrency(branch.grossProfit ?? 0)}
                    </span>,
                    <span key="margin" className="whitespace-nowrap tabular-nums">
                      {branch.grossMarginPct ?? "0.0"}%
                    </span>,
                    formatCurrency(branch.stockLosses ?? 0),
                    formatCurrency(branch.operatingExpenses ?? 0),
                    <span
                      key="net-profit"
                      className={`whitespace-nowrap font-bold ${Number(branch.netProfit ?? 0) < 0 ? "text-danger" : "text-success"}`}
                    >
                      {formatCurrency(branch.netProfit ?? 0)}
                    </span>,
                    branch.completedOrders.toLocaleString(),
                    formatCurrency(branch.grossSales),
                    formatCurrency(branch.refunds),
                    formatCurrency(branch.cancellations),
                    <div key="stock">
                      <span className="font-semibold">
                        {branch.knownStockUnits.toLocaleString()}
                        {branch.unknownStockProducts ? ` ${t("branchStockKnown")}` : ""}
                      </span>
                      {branch.unknownStockProducts ? (
                        <p className="mt-0.5 text-xs text-warning">
                          {branch.unknownStockProducts} {t("branchStockUnknown")}
                        </p>
                      ) : null}
                    </div>,
                  ])}
                />
              </Section>
            </div>
          </ResourceState>
        </div>
        {canManage(auth?.user.role) ? (
          <>
            <TaxReportPanel />
            <StaffLeaderboardPanel />
          </>
        ) : null}
      </div>
    </DashboardShell>
  );
}

function NetSalesChart({ branches }: { branches: BranchPerformanceRow[] }) {
  const scale = branches.reduce(
    ({ low, high }, { netSales }) => ({
      low: Math.min(low, Number(netSales)),
      high: Math.max(high, Number(netSales)),
    }),
    { low: 0, high: 0 },
  );
  const span = scale.high - scale.low || 1;
  const zero = (-scale.low / span) * 100;

  return (
    <ul className="space-y-3">
      {branches.map((branch) => {
        const netSales = Number(branch.netSales);
        const width = (Math.abs(netSales) / span) * 100;
        return (
          <li
            key={branch.id}
            className="grid gap-2 sm:grid-cols-[minmax(9rem,16rem)_1fr_auto] sm:items-center sm:gap-4"
          >
            <div className="min-w-0">
              <p className="wrap-anywhere text-sm font-bold">{branch.name}</p>
              <p className="text-xs text-foreground-secondary">{branch.storeName}</p>
            </div>
            <div
              className="relative h-5 rounded border border-ui-border bg-surface-muted shadow-ui-field"
              aria-hidden="true"
            >
              <span className="absolute inset-y-0 w-px bg-control-border" style={{ left: `${zero}%` }} />
              {width > 0 ? (
                <span
                  className={`absolute inset-y-0.5 rounded-sm shadow-ui-control ${netSales < 0 ? "bg-danger" : "bg-primary"}`}
                  style={{ width: `${width}%`, left: `${netSales < 0 ? zero - width : zero}%` }}
                />
              ) : null}
            </div>
            <span
              className={`whitespace-nowrap text-right text-sm font-bold tabular-nums ${netSales < 0 ? "text-danger" : "text-foreground"}`}
            >
              {formatCurrency(branch.netSales)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
