"use client";

import { ArrowLeftRight, Boxes, ClipboardList, Download } from "lucide-react";
import Link from "next/link";
import { useCallback } from "react";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard-shell";
import { InventoryValuationPanel } from "@/components/inventory-valuation-panel";
import { Badge, DataTable, PageAction, Section, StatCard } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { usePreferences } from "@/components/app-preferences-provider";
import { useLiveEvents } from "@/components/live-events-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api } from "@/lib/api";
import type { InventoryStock } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency, inventoryValue, totalInventoryValue } from "@/lib/dashboard-data";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { canManage } from "@/lib/roles";
import { inventoryReorderRows } from "./inventory-reorder-data";
import { ReorderRuleEditor } from "./reorder-rule-editor";
import { StockTransferQueue } from "./stock-transfer-queue";

export default function InventoryPage() {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { activeStoreId } = useStoreContext();
  const { revisions } = useLiveEvents();
  const loadInventory = useCallback(
    (token: string) => api.inventory(token, activeStoreId ? { storeId: activeStoreId } : undefined),
    [activeStoreId],
  );
  const { data, error, isLoading, reload } = useApiResource<InventoryStock[]>(
    loadInventory,
    `dashboard:inventory:${activeStoreId || "all"}:${revisions.SALE_COMPLETED}:${revisions.LOW_STOCK}:${revisions.TRANSFER_APPROVED}`,
  );
  const rules = useApiResource(api.inventoryReorderRules);
  const inventory = data ?? [];
  const columns = [t("product"), t("branch"), t("onHand"), t("minimumStock"), t("targetStock"), t("neededStock"), t("value"), t("status")];
  const rows = inventoryReorderRows(inventory, rules.data ?? []);
  const low = rows.filter((row) => row.isLow).sort((first, second) => second.needed - first.needed);
  const loading = isLoading || rules.isLoading;
  const loadError = error ?? rules.error;
  const retry = error ? reload : rules.reload;
  const descriptions = { forbiddenTitle: t("forbidden"), forbiddenDescription: t("forbiddenDescription"), errorTitle: t("requestFailed"), retryLabel: t("retry") };

  function exportInventory() {
    const records = [columns, ...rows.map(({ product, branch, quantity, minimum, target, needed, balance, isLow, active, archived }) => [
      product, branch, quantity, minimum, target, needed, (balance ? inventoryValue(balance) : 0).toFixed(2), t(archived ? "archived" : !active ? "inactive" : isLow ? "reorder" : "healthy"),
    ])];
    downloadCsv("storepilot-inventory.csv", records);
  }

  return (
    <DashboardShell
      title={t("inventory")}
      description={t("inventoryDescription")}
      action={<>
        <Link href="/dashboard/inventory/counts" className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted"><ClipboardList size={16} aria-hidden="true" /> {t("stockCounts")}</Link>
        <a href="#stock-transfers" className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted"><ArrowLeftRight size={16} aria-hidden="true" /> {t("transferQueue")}</a>
        <PageAction onClick={exportInventory} disabled={loading || Boolean(loadError) || !rows.length}><Download size={16} aria-hidden="true" /> {t("export")}</PageAction>
      </>}
    >
      <div className="grid gap-4 md:grid-cols-3">
        <StatCard label={t("value")} value={formatCurrency(totalInventoryValue(inventory))} change={t("active")} tone="emerald" />
        <StatCard label={t("lowStock")} value={loading || loadError ? "—" : String(low.length)} change={t("minimumStock")} tone="amber" />
        <StatCard label={t("stock")} value={String(inventory.reduce((total, item) => total + item.quantity, 0))} change={t("onHand")} tone="blue" />
      </div>

      <div className={`mt-6 grid items-start gap-6 ${canManage(auth?.user.role) ? "xl:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]" : ""}`}>
        <Section
          title={t("lowStock")}
          aside={
            canManage(auth?.user.role) && low.length > 0 ? (
              <Link
                href={`/dashboard/purchases?create=1&branchId=${encodeURIComponent(low[0].branchId)}&productId=${encodeURIComponent(low[0].productId)}&qty=${low[0].needed}`}
                className="inline-flex h-8 items-center rounded-md border border-control-border bg-surface px-2.5 text-xs font-semibold text-primary shadow-ui-control hover:bg-surface-muted"
              >
                {t("generatePo")} ({low.length})
              </Link>
            ) : null
          }
        >
          <ResourceState {...descriptions} isLoading={loading} error={loadError} isEmpty={!low.length} emptyTitle={t("noLowStock")} emptyDescription={t("noLowStockDescription")} onRetry={retry}>
            <DataTable
              stackOnMobile
              columns={[
                ...columns.slice(0, 6),
                ...(canManage(auth?.user.role) ? [t("actions")] : []),
              ]}
              rows={low.map(({ product, branch, productId, branchId, quantity, minimum, target, needed }) => [
                product,
                branch,
                quantity,
                minimum,
                target,
                <span key="needed" className="font-bold text-warning">{needed}</span>,
                ...(canManage(auth?.user.role)
                  ? [
                      <Link
                        key="restock"
                        href={`/dashboard/purchases?create=1&branchId=${encodeURIComponent(branchId)}&productId=${encodeURIComponent(productId)}&qty=${needed}`}
                        className="inline-flex min-h-9 items-center justify-center rounded-md border border-control-border bg-surface px-2.5 text-xs font-semibold text-primary shadow-ui-control hover:bg-surface-muted"
                      >
                        {t("restockPo")}
                      </Link>,
                    ]
                  : []),
              ])}
            />
          </ResourceState>
        </Section>
        {canManage(auth?.user.role) ? <ReorderRuleEditor rules={rules.data ?? []} rulesReady={!rules.isLoading && !rules.error} onSaved={() => { clearResourceCache("/inventory-stock/reorder-rules"); rules.reload(); }} /> : null}
      </div>

      <div className="mt-6">
        <Section title={t("branchStock")} aside={<Boxes size={16} className="text-foreground-muted" />}>
          <ResourceState
            {...descriptions}
            isLoading={loading}
            error={loadError}
            isEmpty={!rows.length}
            emptyTitle={t("empty")}
            emptyDescription={t("emptyDescription")}
            onRetry={retry}
          >
            <DataTable
              columns={columns}
              rows={rows.map(({ product, branch, quantity, minimum, target, needed, balance, isLow, active, archived }) => [
                <span key="product" className="font-semibold text-foreground">{product}</span>,
                branch,
                quantity,
                minimum,
                target,
                needed,
                formatCurrency(balance ? inventoryValue(balance) : 0),
                <Badge key="status" tone={!active ? "slate" : isLow ? "amber" : "emerald"}>
                  {t(archived ? "archived" : !active ? "inactive" : isLow ? "reorder" : "healthy")}
                </Badge>,
              ])}
            />
          </ResourceState>
        </Section>
      </div>

      <div id="stock-transfers" tabIndex={-1} className="mt-6 scroll-mt-48 lg:scroll-mt-24">
        <StockTransferQueue inventory={data} onReceived={() => { clearResourceCache("/inventory-stock", "/stock-movements"); reload(); }} />
      </div>

      {canManage(auth?.user.role) ? (
        <div className="mt-6">
          <InventoryValuationPanel />
        </div>
      ) : null}
    </DashboardShell>
  );
}
