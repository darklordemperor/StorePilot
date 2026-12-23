"use client";

import { Download } from "lucide-react";
import { useCallback } from "react";
import { LoadingState, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { Badge, DataTable, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useStoreContext } from "@/components/store-context-provider";
import { api } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

export function SupplierScorecardPanel() {
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const load = useCallback(
    (token: string) => api.supplierScorecard(token, activeStoreId || undefined),
    [activeStoreId],
  );
  const resource = useApiResource(load);
  const rows = resource.data ?? [];

  return (
    <Section
      title={t("supplierScorecardTitle")}
      aside={
        <button
          type="button"
          disabled={!rows.length}
          onClick={() =>
            downloadCsv("storepilot-supplier-scorecard.csv", [
              ["Supplier", "Lead Time (d)", "Orders", "Open", "Cancelled", "Total Spend", "Fulfillment %", "On-Time %"],
              ...rows.map((r) => [
                r.supplierName,
                r.leadTimeDays,
                r.orderCount,
                r.openOrders,
                r.cancelledOrders,
                r.totalSpend.toFixed(2),
                r.fulfillmentPct.toFixed(1),
                r.onTimeRatePct === null ? "" : r.onTimeRatePct.toFixed(1),
              ]),
            ])
          }
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-ui-border bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-muted disabled:opacity-50"
        >
          <Download size={14} aria-hidden="true" /> {t("exportCsv")}
        </button>
      }
    >
      <RequestErrorNotice error={resource.error} className="mb-3" />
      {resource.isLoading && !resource.data ? <LoadingState><TableSkeleton columns={6} rows={3} /></LoadingState> : null}
      {rows.length > 0 ? (
        <DataTable
          columns={[t("supplier"), t("leadTimeDays"), t("purchaseOrders"), t("totalSpend"), t("fulfillmentRate"), t("onTimeRate")]}
          rows={rows.map((row) => [
            <span key="name" className="font-semibold text-foreground">{row.supplierName}</span>,
            t("daysCount").replace("{count}", String(row.leadTimeDays)),
            `${row.orderCount} (${t("openOrdersCount").replace("{count}", String(row.openOrders))})`,
            formatCurrency(row.totalSpend),
            <Badge key="ful" tone={row.fulfillmentPct >= 90 ? "emerald" : row.fulfillmentPct >= 70 ? "amber" : "rose"}>
              {row.fulfillmentPct.toFixed(1)}%
            </Badge>,
            row.onTimeRatePct === null ? (
              "—"
            ) : (
              <Badge key="ot" tone={row.onTimeRatePct >= 80 ? "emerald" : "amber"}>
                {row.onTimeRatePct.toFixed(1)}%
              </Badge>
            ),
          ])}
        />
      ) : null}
    </Section>
  );
}
