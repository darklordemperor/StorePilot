"use client";

import { useCallback, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { DataTable, Section, StatCard } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { TableSkeleton } from "@/components/skeleton";
import { useStoreContext } from "@/components/store-context-provider";
import { api, stockLossReasons } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { stockLossReasonLabels } from "@/lib/i18n";
import { useApiResource } from "@/lib/use-api-resource";

const inputClass = "mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field px-3 text-sm text-foreground";

/** Today in the store, as YYYY-MM-DD. */
const dayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** What written-off stock and goods sent back to suppliers had cost. */
export function StockLossesPanel({ revision }: { revision: number }) {
  const { t } = usePreferences();
  const { activeStoreId, timezone } = useStoreContext();
  const today = dayIn(timezone);
  const [range, setRange] = useState<{ startDate?: string; endDate?: string }>({});
  const startDate = range.startDate ?? `${today.slice(0, 8)}01`;
  const endDate = range.endDate ?? today;
  const isValid = Boolean(startDate && endDate) && startDate <= endDate;
  const load = useCallback(
    async (token: string) => (isValid ? api.stockLosses(token, { storeId: activeStoreId || undefined, startDate, endDate }) : null),
    [activeStoreId, endDate, isValid, startDate],
  );
  const { data, error, isLoading, reload } = useApiResource(load, revision);

  return (
    <Section title={t("stockLosses")}>
      <p className="mb-4 text-sm text-foreground-secondary">{t("stockLossesDescription")}</p>
      <div className="mb-4 grid max-w-md gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("reportStartDate")}
          <input type="date" max={endDate || today} value={startDate} onChange={(event) => setRange((current) => ({ ...current, startDate: event.target.value }))} className={inputClass} />
        </label>
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("reportEndDate")}
          <input type="date" min={startDate} max={today} value={endDate} onChange={(event) => setRange((current) => ({ ...current, endDate: event.target.value }))} className={inputClass} />
        </label>
      </div>
      {isValid ? (
        <ResourceState
          skeleton={<TableSkeleton columns={4} rows={3} />}
          isLoading={isLoading && !data}
          error={error}
          isEmpty={!data?.reasons.length}
          emptyTitle={t("noStockLosses")}
          emptyDescription={t("noStockLossesHint")}
          forbiddenTitle={t("forbidden")}
          forbiddenDescription={t("forbiddenDescription")}
          errorTitle={t("requestFailed")}
          retryLabel={t("retry")}
          onRetry={reload}
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {stockLossReasons.map((reason) => {
                const total = data?.reasons.find((item) => item.reason === reason);
                return (
                  <StatCard
                    key={reason}
                    label={t(stockLossReasonLabels[reason])}
                    value={formatCurrency(total?.value ?? 0)}
                    change={`${total?.units ?? 0} ${t("unitUnits")}`}
                    tone={reason === "SUPPLIER_RETURN" ? "blue" : "amber"}
                  />
                );
              })}
            </div>
            <DataTable
              columns={[t("product"), t("stockLossReason"), t("quantity"), t("stockLossCost")]}
              rows={(data?.products ?? []).map((row) => [
                <div key="product">
                  {row.product}
                  <p className="font-mono text-xs text-foreground-secondary">{row.sku}</p>
                </div>,
                t(stockLossReasonLabels[row.reason]),
                row.units,
                formatCurrency(row.value),
              ])}
            />
            {data && data.productCount > data.products.length ? (
              <p className="text-xs text-foreground-secondary">{t("stockLossesTop").replace("{count}", String(data.products.length))}</p>
            ) : null}
          </div>
        </ResourceState>
      ) : (
        <p role="alert" className="text-sm text-danger">{t("reportInvalidDates")}</p>
      )}
    </Section>
  );
}
