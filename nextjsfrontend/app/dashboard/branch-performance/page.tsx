"use client";

import { useCallback, useState, type FormEvent } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { DashboardShell } from "@/components/dashboard-shell";
import { Badge, DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, type BranchPerformanceQuery, type BranchPerformanceRow } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

const fieldClass =
  "mt-1 h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";
const bangkokDay = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

function currentMonth(): BranchPerformanceQuery {
  const endDate = bangkokDay();
  return { startDate: `${endDate.slice(0, 7)}-01`, endDate, storeId: "" };
}

export default function BranchPerformancePage() {
  const { t } = usePreferences();
  const stores = useApiResource(api.stores);
  const [fields, setFields] = useState(currentMonth);
  const [range, setRange] = useState(fields);
  const invalid = !fields.startDate || !fields.endDate || fields.startDate > fields.endDate;
  const modified =
    fields.startDate !== range.startDate ||
    fields.endDate !== range.endDate ||
    fields.storeId !== range.storeId;
  const load = useCallback((token: string) => api.branchPerformance(token, range), [range]);
  const report = useApiResource(load);
  const branches = report.data?.branches ?? [];

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invalid && modified) setRange(fields);
  }

  return (
    <DashboardShell title={t("branchPerformance")} description={t("branchPerformanceDescription")}>
      <div className="space-y-6">
        <Section title={t("branchReportPeriod")}>
          <form onSubmit={apply} aria-label={t("branchReportPeriod")} className="space-y-3">
            <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
              <label className="min-w-0 text-sm font-semibold">
                {t("reportStartDate")}
                <input
                  type="date"
                  className={fieldClass}
                  value={fields.startDate}
                  max={bangkokDay()}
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
                  max={bangkokDay()}
                  onChange={(event) => setFields((current) => ({ ...current, endDate: event.target.value }))}
                  required
                />
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {t("customerStore")}
                <select
                  className={fieldClass}
                  value={fields.storeId}
                  disabled={stores.isLoading || Boolean(stores.error)}
                  onChange={(event) => setFields((current) => ({ ...current, storeId: event.target.value }))}
                >
                  <option value="">{t("allCustomerStores")}</option>
                  {stores.data?.map((store) => (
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
            <p className="text-sm text-foreground-secondary">{t("branchReportBangkok")}</p>
            {fields.startDate && fields.endDate && invalid ? (
              <p role="alert" className="text-sm text-danger">
                {t("reportInvalidDates")}
              </p>
            ) : null}
            <RequestErrorNotice error={stores.error} />
          </form>
        </Section>

        <div aria-busy={report.isLoading}>
          <ResourceState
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
                <DataTable
                  stackOnMobile
                  columns={[
                    t("branch"),
                    t("branchNetSales"),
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
