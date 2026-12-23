"use client";

import { Download } from "lucide-react";
import { useCallback, useState } from "react";
import { CardsSkeleton, LoadingState, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { Badge, DataTable, Section, StatCard } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useStoreContext } from "@/components/store-context-provider";
import { api } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

export function InventoryValuationPanel() {
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const [days, setDays] = useState(30);
  const [deadStockOnly, setDeadStockOnly] = useState(false);
  const load = useCallback(
    (token: string) => api.inventoryValuation(token, { storeId: activeStoreId || undefined, deadStockDays: days }),
    [activeStoreId, days],
  );
  const resource = useApiResource(load);
  const data = resource.data;
  const visibleItems = (data?.items ?? []).filter((item) => !deadStockOnly || item.isDeadStock);

  return (
    <Section
      title={t("inventoryValuationTitle")}
      aside={
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex h-9 items-center gap-1.5 rounded-md border border-control-border bg-surface px-2.5 text-xs font-semibold text-foreground">
            <input
              type="checkbox"
              checked={deadStockOnly}
              onChange={(e) => setDeadStockOnly(e.target.checked)}
            />
            {t("deadStockOnly")}
          </label>
          <select
            aria-label={t("deadStockCount")}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="h-9 rounded-md border border-control-border bg-surface px-2.5 text-xs font-semibold text-foreground"
          >
            {[30, 60, 90].map((d) => (
              <option key={d} value={d}>
                {d}d
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!data?.items.length}
            onClick={() =>
              downloadCsv(`storepilot-valuation-${days}d.csv`, [
                ["SKU", "Name", "Units", "Unit Cost", "Cost Value", "Retail Value", "Dead Stock"],
                ...(data?.items ?? []).map((item) => [
                  item.sku,
                  item.name,
                  item.quantity,
                  item.unitCost.toFixed(2),
                  item.costValue.toFixed(2),
                  item.retailValue.toFixed(2),
                  item.isDeadStock ? "YES" : "NO",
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
      {resource.isLoading && !data ? <LoadingState><div className="space-y-4"><CardsSkeleton className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" /><TableSkeleton columns={6} /></div></LoadingState> : null}
      {data ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label={t("totalCostValue")} value={formatCurrency(data.totalCostValue)} change={`${data.totalUnits} units`} tone="blue" />
            <StatCard label={t("totalRetailValue")} value={formatCurrency(data.totalRetailValue)} change="Retail" tone="emerald" />
            <StatCard label={t("deadStockCount")} value={String(data.deadStockCount)} change={`${data.deadStockDays}d`} tone="amber" />
            <StatCard label={t("deadStockCount")} value={formatCurrency(data.deadStockCostValue)} change="Cost tied up" tone="amber" />
          </div>
          {visibleItems.length > 0 ? (
            <DataTable
              columns={[t("sku"), t("name"), t("quantity"), t("totalCostValue"), t("totalRetailValue"), t("status")]}
              rows={visibleItems.slice(0, 15).map((item) => [
                <span key="sku" className="font-mono text-xs">{item.sku}</span>,
                item.name,
                item.quantity,
                formatCurrency(item.costValue),
                formatCurrency(item.retailValue),
                <Badge key="dead" tone={item.isDeadStock ? "amber" : "emerald"}>
                  {item.isDeadStock ? `${data.deadStockDays}d+` : t("active")}
                </Badge>,
              ])}
            />
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}
