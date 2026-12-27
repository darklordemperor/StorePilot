"use client";

import { Download } from "lucide-react";
import { useCallback, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { TableSkeleton } from "@/components/skeleton";
import { useStoreContext } from "@/components/store-context-provider";
import { api, type TaxReportMonth } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency, formatYmdInTimeZone } from "@/lib/dashboard-data";
import type { TranslationKey } from "@/lib/i18n";
import { useApiResource } from "@/lib/use-api-resource";

const YEARS_BACK = 6;

const amounts = [
  ["salesAmount", "taxReportSalesAmount"],
  ["salesTax", "taxReportSalesTax"],
  ["returnsAmount", "taxReportReturns"],
  ["returnsTax", "taxReportReturnsTax"],
  ["netAmount", "taxReportNet"],
  ["untaxedAmount", "taxReportUntaxed"],
  ["netTax", "taxCollected"],
] as const satisfies ReadonlyArray<readonly [keyof TaxReportMonth, TranslationKey]>;

export function TaxReportPanel() {
  const { t, language } = usePreferences();
  const { activeStoreId, timezone } = useStoreContext();
  const thisYear = Number(formatYmdInTimeZone(undefined, timezone).slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const load = useCallback(
    (token: string) => api.taxReport(token, { year, storeId: activeStoreId || undefined }),
    [activeStoreId, year],
  );
  const { data, error, isLoading, reload } = useApiResource(load);
  const months = data?.months ?? [];
  const columns = [t("taxReportMonth"), t("taxReportSales"), ...amounts.map(([, label]) => t(label))];
  const monthName = new Intl.DateTimeFormat(language === "th" ? "th-TH" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <Section
      title={t("taxReport")}
      aside={
        <PageAction
          disabled={!months.length}
          onClick={() => {
            downloadCsv(`storepilot-sales-tax-${year}.csv`, [
              columns,
              ...months.map((row) => [row.month, row.sales, ...amounts.map(([field]) => Number(row[field]))]),
            ]);
          }}
        >
          <Download size={16} aria-hidden="true" /> {t("exportCsv")}
        </PageAction>
      }
    >
      <p className="mb-4 text-sm text-foreground-secondary">{t("taxReportDescription")}</p>
      <label className="mb-4 block max-w-40 text-sm font-semibold text-foreground-secondary">
        {t("taxReportYear")}
        <select
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
          className="mt-1 h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field"
        >
          {Array.from({ length: YEARS_BACK }, (_, back) => thisYear - back).map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
      </label>
      <ResourceState
        skeleton={<TableSkeleton columns={columns.length} stackOnMobile />}
        isLoading={isLoading}
        error={error}
        isEmpty={!months.length}
        emptyTitle={t("noTaxReportRows")}
        emptyDescription={t("noTaxReportRowsDescription")}
        forbiddenTitle={t("forbidden")}
        forbiddenDescription={t("forbiddenDescription")}
        errorTitle={t("requestFailed")}
        retryLabel={t("retry")}
        onRetry={reload}
      >
        <DataTable
          stackOnMobile
          columns={columns}
          rows={months.map((row) => [
            <span key="month" className="whitespace-nowrap font-semibold">{monthName.format(new Date(`${row.month}-01T00:00:00Z`))}</span>,
            row.sales.toLocaleString(),
            ...amounts.map(([field]) => (
              <span key={field} className={`whitespace-nowrap tabular-nums ${field === "netTax" ? "font-bold" : ""}`}>{formatCurrency(row[field])}</span>
            )),
          ])}
        />
      </ResourceState>
    </Section>
  );
}
