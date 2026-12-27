"use client";

import { Download } from "lucide-react";
import { useCallback, useState } from "react";
import { LoadingState, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { DataTable, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useStoreContext } from "@/components/store-context-provider";
import { api } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/dashboard-data";
import { roleLabels } from "@/lib/i18n";
import { useApiResource } from "@/lib/use-api-resource";

export function StaffLeaderboardPanel() {
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const [rate, setRate] = useState(2);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const load = useCallback(
    (token: string) =>
      api.staffPerformance(token, {
        storeId: activeStoreId || undefined,
        commissionRate: rate,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      }),
    [activeStoreId, rate, startDate, endDate],
  );
  const resource = useApiResource(load);
  const rows = resource.data?.leaderboard ?? [];

  return (
    <Section
      title={t("staffLeaderboardTitle")}
      aside={
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label={t("startDate")}
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="h-9 rounded-md border border-control-border bg-surface px-2 text-xs text-foreground"
          />
          <input
            type="date"
            aria-label={t("endDate")}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="h-9 rounded-md border border-control-border bg-surface px-2 text-xs text-foreground"
          />
          <label className="flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary">
            <span>{t("commissionRate")}</span>
            <input
              type="number"
              min={0}
              max={50}
              step={0.5}
              value={rate}
              onChange={(e) => setRate(Math.max(0, Math.min(50, Number(e.target.value) || 0)))}
              className="h-9 w-20 rounded-md border border-control-border bg-surface px-2 text-xs text-foreground"
            />
          </label>
          <button
            type="button"
            disabled={!rows.length}
            onClick={() =>
              downloadCsv("storepilot-staff-leaderboard.csv", [
                ["Name", "Email", "Role", "Orders", "Gross Sales", "Refunds", "Net Sales", "Avg Basket", "Refund %", `Commission (${rate}%)`],
                ...rows.map((row) => [
                  row.name,
                  row.email,
                  row.role,
                  row.orderCount,
                  row.grossSales.toFixed(2),
                  row.refunds.toFixed(2),
                  row.netSales.toFixed(2),
                  row.averageBasket.toFixed(2),
                  row.refundRatePct.toFixed(1),
                  row.estimatedCommission.toFixed(2),
                ]),
              ])
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-ui-border bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-muted disabled:opacity-50"
          >
            <Download size={14} aria-hidden="true" /> {t("exportCsv")}
          </button>
        </div>
      }
    >
      <RequestErrorNotice error={resource.error} className="mb-3" />
      {resource.isLoading && !resource.data ? <LoadingState><TableSkeleton columns={7} rows={3} /></LoadingState> : null}
      {rows.length > 0 ? (
        <DataTable
          columns={[t("name"), t("role"), t("salesOrders"), t("branchNetSales"), t("averageBasket"), t("refundShare"), t("estimatedCommission")]}
          rows={rows.map((row) => [
            row.name,
            t(roleLabels[row.role]),
            row.orderCount,
            formatCurrency(row.netSales),
            formatCurrency(row.averageBasket),
            `${row.refundRatePct.toFixed(1)}%`,
            formatCurrency(row.estimatedCommission),
          ])}
        />
      ) : null}
    </Section>
  );
}
