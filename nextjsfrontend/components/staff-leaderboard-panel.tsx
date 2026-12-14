"use client";

import { useCallback, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { DataTable, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useStoreContext } from "@/components/store-context-provider";
import { api } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

export function StaffLeaderboardPanel() {
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const [rate, setRate] = useState(2);
  const load = useCallback(
    (token: string) => api.staffPerformance(token, { storeId: activeStoreId || undefined, commissionRate: rate }),
    [activeStoreId, rate],
  );
  const resource = useApiResource(load);
  const rows = resource.data?.leaderboard ?? [];

  return (
    <Section
      title={t("staffLeaderboardTitle")}
      aside={
        <label className="flex items-center gap-2 text-xs font-semibold text-foreground-secondary">
          <span>%</span>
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
      }
    >
      <RequestErrorNotice error={resource.error} className="mb-3" />
      {rows.length > 0 ? (
        <DataTable
          columns={[t("name"), t("role"), t("salesOrders"), t("branchNetSales"), "Avg", "Refund %", t("estimatedCommission")]}
          rows={rows.map((row) => [
            row.name,
            row.role,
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
