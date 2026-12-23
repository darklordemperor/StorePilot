"use client";

import { ArrowLeftRight, Boxes, ClipboardList, Download } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard-shell";
import { InventoryValuationPanel } from "@/components/inventory-valuation-panel";
import { Badge, DataTable, Field, PageAction, Section, StatCard } from "@/components/dashboard-ui";
import { Pager } from "@/components/pager";
import { TableSkeleton } from "@/components/skeleton";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { usePreferences } from "@/components/app-preferences-provider";
import { useLiveEvents } from "@/components/live-events-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api } from "@/lib/api";
import type { StockLevel } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/dashboard-data";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { canManage } from "@/lib/roles";
import { useDebounced } from "@/lib/use-debounced";
import { usePagedList } from "@/lib/use-paged-list";
import { ReorderRuleEditor } from "./reorder-rule-editor";
import { StockTransferQueue } from "./stock-transfer-queue";

const stockValue = (row: StockLevel) => (row.quantity * Math.round(Number(row.price) * 100)) / 100;

function stockStatus(row: StockLevel) {
  if (row.isArchived) return "archived";
  if (!row.isActive) return "inactive";
  return row.isLow ? "reorder" : "healthy";
}

export default function InventoryPage() {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { activeStoreId } = useStoreContext();
  const { revisions } = useLiveEvents();
  const canEdit = canManage(auth?.user.role);
  const [search, setSearch] = useState("");
  const [exportError, setExportError] = useState<Error | null>(null);
  const [exporting, setExporting] = useState(false);
  const term = useDebounced(search.trim());
  const storeId = activeStoreId || undefined;
  const revision = `${revisions.SALE_COMPLETED}:${revisions.LOW_STOCK}:${revisions.TRANSFER_APPROVED}`;
  const loadSummary = useCallback((token: string) => api.stockSummary(token, { storeId }), [storeId]);
  const loadLow = useCallback(
    (token: string, query: { limit: number; offset: number }) => api.stockLevels(token, { ...query, storeId, view: "low" }),
    [storeId],
  );
  const loadAll = useCallback(
    (token: string, query: { limit: number; offset: number }) => api.stockLevels(token, { ...query, storeId, search: term }),
    [storeId, term],
  );
  const summary = useApiResource(loadSummary, revision);
  const low = usePagedList(loadLow, { pageSize: 10, revision });
  const all = usePagedList(loadAll, { revision });
  const noNumber = summary.isLoading ? null : "—";
  const firstLow = low.page === 0 ? low.items[0] : undefined;
  const columns = [t("product"), t("branch"), t("onHand"), t("minimumStock"), t("targetStock"), t("neededStock"), t("value"), t("status")];
  const descriptions = { forbiddenTitle: t("forbidden"), forbiddenDescription: t("forbiddenDescription"), errorTitle: t("requestFailed"), retryLabel: t("retry") };

  function reloadStock() {
    clearResourceCache("/inventory-stock", "/stock-movements");
    summary.reload();
    low.reload();
    all.reload();
  }

  async function exportInventory() {
    if (!auth || exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const { items } = await api.stockLevels(auth.accessToken, { storeId, search: term });
      downloadCsv("storepilot-inventory.csv", [
        columns,
        ...items.map((row) => [row.product, row.branch, row.quantity, row.minimum, row.target, row.needed, stockValue(row).toFixed(2), t(stockStatus(row))]),
      ]);
    } catch (failure) {
      setExportError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setExporting(false);
    }
  }

  return (
    <DashboardShell
      title={t("inventory")}
      description={t("inventoryDescription")}
      action={<>
        <Link href="/dashboard/inventory/counts" className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted"><ClipboardList size={16} aria-hidden="true" /> {t("stockCounts")}</Link>
        <a href="#stock-transfers" className="inline-flex min-h-11 items-center gap-2 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted"><ArrowLeftRight size={16} aria-hidden="true" /> {t("transferQueue")}</a>
        <PageAction onClick={exportInventory} disabled={exporting || !all.items.length}><Download size={16} aria-hidden="true" /> {t(exporting ? "loading" : "export")}</PageAction>
      </>}
    >
      <RequestErrorNotice error={exportError ?? summary.error} className="mb-4" />
      <div className="grid gap-4 md:grid-cols-3">
        <StatCard label={t("value")} value={summary.data ? formatCurrency(summary.data.value) : noNumber} change={t("active")} tone="emerald" />
        <StatCard label={t("lowStock")} value={summary.data ? String(summary.data.lowCount) : noNumber} change={t("minimumStock")} tone="amber" />
        <StatCard label={t("stock")} value={summary.data ? String(summary.data.units) : noNumber} change={t("onHand")} tone="blue" />
      </div>

      <div className={`mt-6 grid items-start gap-6 ${canEdit ? "xl:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]" : ""}`}>
        <Section
          title={t("lowStock")}
          aside={
            canEdit && firstLow ? (
              <Link
                href={`/dashboard/purchases?create=1&branchId=${encodeURIComponent(firstLow.branchId)}&productId=${encodeURIComponent(firstLow.productId)}&qty=${firstLow.needed}`}
                className="inline-flex h-8 items-center rounded-md border border-control-border bg-surface px-2.5 text-xs font-semibold text-primary shadow-ui-control hover:bg-surface-muted"
              >
                {t("generatePo")} ({summary.data?.lowCount ?? low.items.length})
              </Link>
            ) : null
          }
        >
          <ResourceState skeleton={<TableSkeleton columns={9} stackOnMobile />} {...descriptions} isLoading={low.isLoading} error={low.error} isEmpty={!low.items.length} emptyTitle={t("noLowStock")} emptyDescription={t("noLowStockDescription")} onRetry={low.reload}>
            <DataTable
              stackOnMobile
              columns={[
                ...columns.slice(0, 6),
                ...(canEdit ? [t("actions")] : []),
              ]}
              rows={low.items.map(({ product, branch, productId, branchId, quantity, minimum, target, needed }) => [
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
          <Pager {...low} label={t("lowStockPages")} onChange={low.setPage} />
        </Section>
        {canEdit ? <ReorderRuleEditor onSaved={reloadStock} /> : null}
      </div>

      <div className="mt-6">
        <Section title={t("branchStock")} aside={<Boxes size={16} className="text-foreground-muted" />}>
          <div className="mb-4 max-w-sm">
            <Field type="search" label={t("searchProducts")} placeholder={t("searchProductsPlaceholder")} value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <ResourceState
            skeleton={<TableSkeleton columns={8} />}
            {...descriptions}
            isLoading={all.isLoading}
            error={all.error}
            isEmpty={!all.items.length}
            emptyTitle={t(term ? "noMatchingProducts" : "empty")}
            emptyDescription={t(term ? "noMatchingProductsDescription" : "emptyDescription")}
            onRetry={all.reload}
          >
            <DataTable
              columns={columns}
              rows={all.items.map((row) => [
                <span key="product" className="font-semibold text-foreground">{row.product}</span>,
                row.branch,
                row.quantity,
                row.minimum,
                row.target,
                row.needed,
                formatCurrency(stockValue(row)),
                <Badge key="status" tone={!row.isActive || row.isArchived ? "slate" : row.isLow ? "amber" : "emerald"}>{t(stockStatus(row))}</Badge>,
              ])}
            />
          </ResourceState>
          <Pager {...all} label={t("branchStockPages")} onChange={all.setPage} />
        </Section>
      </div>

      <div id="stock-transfers" tabIndex={-1} className="mt-6 scroll-mt-48 lg:scroll-mt-24">
        <StockTransferQueue stockRevision={revision} onReceived={reloadStock} />
      </div>

      {canEdit ? (
        <div className="mt-6">
          <InventoryValuationPanel />
        </div>
      ) : null}
    </DashboardShell>
  );
}
