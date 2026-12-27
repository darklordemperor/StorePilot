"use client";

import { ReceiptText, Trash2 } from "lucide-react";
import { type RefObject, useCallback, useEffect, useState } from "react";
import { TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { Badge, DataTable, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, type Branch, type SalesOrder, type Store } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { salesOrderStatusLabels } from "@/lib/i18n";
import { useApiResource } from "@/lib/use-api-resource";
import { orderFieldClass, orderSecondaryButton } from "./order-items-editor";
import { SalesReportExport } from "./sales-report-export";

export type OrderAction = "COMPLETED" | "REFUNDED" | "DELETE";

const pageSize = 20;

function preloadDetails() {
  // A click retries a failed preload and displays a localized error.
  void import("./order-details-panel").catch(() => undefined);
}

export function OrderQueue({ branches, stores, searchField, canEdit, canDelete, revision, busy, actionError, onView, onAction }: {
  branches: Branch[];
  stores: Store[];
  searchField: RefObject<HTMLInputElement | null>;
  canEdit: boolean;
  canDelete: boolean;
  revision: number;
  busy: boolean;
  actionError: Error | string | null;
  onView: (order: SalesOrder) => void;
  onAction: (order: SalesOrder, action: OrderAction) => void;
}) {
  const { t } = usePreferences();
  const [search, setSearch] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [branchId, setBranchId] = useState("");
  const [status, setStatus] = useState<SalesOrder["status"] | "">("");
  const [page, setPage] = useState(1);
  const searchText = search.trim();
  const searchPending = searchText !== orderSearch;
  const filtered = Boolean(orderSearch || branchId || status);
  const storeNames = new Map(stores.map((store) => [store.id, store.name]));

  useEffect(() => {
    if (searchText === orderSearch) return;
    const timer = window.setTimeout(() => {
      setOrderSearch(searchText);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchText, orderSearch]);

  const loadQueue = useCallback((token: string) => api.salesOrders(token, {
    search: orderSearch,
    branchId,
    status: status || undefined,
    offset: (page - 1) * pageSize,
    limit: pageSize + 1,
  }), [branchId, orderSearch, page, status]);
  const { data, error, isLoading, reload } = useApiResource(loadQueue, revision);
  const returnToPrevious = !isLoading && page > 1 && data?.length === 0;

  useEffect(() => {
    if (returnToPrevious) queueMicrotask(() => setPage((current) => current === page ? page - 1 : current));
  }, [page, returnToPrevious]);

  function clearFilters() {
    setSearch("");
    setOrderSearch("");
    setBranchId("");
    setStatus("");
    setPage(1);
    searchField.current?.focus();
  }

  const rows = (data ?? []).slice(0, pageSize);
  const nextAvailable = !isLoading && !searchPending && (data?.length ?? 0) > pageSize;
  const previousAvailable = !isLoading && !searchPending && page > 1;

  return (
    <Section title={t("orderQueue")} aside={<ReceiptText size={16} aria-hidden="true" className="text-foreground-muted" />}>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block min-w-0 text-sm font-semibold text-foreground-secondary sm:col-span-2 lg:col-span-1">
          {t("searchOrders")}
          <input ref={searchField} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("searchOrdersPlaceholder")} className={`${orderFieldClass} placeholder:text-foreground-muted`} />
        </label>
        <label className="block min-w-0 text-sm font-semibold text-foreground-secondary">
          {t("branch")}
          <select value={branchId} onChange={(event) => { setBranchId(event.target.value); setPage(1); }} className={orderFieldClass}>
            <option value="">{t("allBranches")}</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>
              {stores.length > 1 ? `${storeNames.get(branch.storeId) ?? branch.name} · ${branch.name}` : branch.name}
              {branch.archivedAt ? ` (${t("archived")})` : ""}
            </option>)}
          </select>
        </label>
        <label className="block min-w-0 text-sm font-semibold text-foreground-secondary">
          {t("status")}
          <select value={status} onChange={(event) => { setStatus(event.target.value as typeof status); setPage(1); }} className={orderFieldClass}>
            <option value="">{t("allOrderStatuses")}</option>
            {Object.entries(salesOrderStatusLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select>
        </label>
        {filtered || search ? <button type="button" onClick={clearFilters} className={`${orderSecondaryButton} justify-self-start sm:col-span-full`}>{t("clearFilters")}</button> : null}
      </div>
      <SalesReportExport filters={{ search: orderSearch, branchId, status: status || undefined }} pendingSearch={searchPending} />
      <RequestErrorNotice error={actionError} className="mb-3 text-sm text-danger" />
      <ResourceState
        skeleton={<TableSkeleton columns={6} stackOnMobile />}
        isLoading={isLoading || returnToPrevious || searchPending}
        error={error}
        isEmpty={!rows.length}
        emptyTitle={t(filtered ? "noMatchingOrders" : "empty")}
        emptyDescription={t(filtered ? "noMatchingOrdersDescription" : "emptyDescription")}
        forbiddenTitle={t("forbidden")}
        forbiddenDescription={t("forbiddenDescription")}
        errorTitle={t("requestFailed")}
        retryLabel={t("retry")}
        onRetry={reload}
      >
        <DataTable
          stackOnMobile
          columns={[t("order"), t("customer"), t("branch"), t("total"), t("status"), ...(canEdit ? [t("actions")] : [])]}
          rows={rows.map((order) => [
            <button key="number" id={`order-link-${order.id}`} type="button" aria-haspopup="dialog" aria-label={`${t("viewOrder")} ${order.orderNumber}`} onPointerEnter={preloadDetails} onFocus={preloadDetails} onClick={() => onView(order)} className="inline-flex min-h-11 items-center whitespace-nowrap text-left font-semibold text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary">
              {order.orderNumber}
            </button>,
            order.customer?.name ?? "—",
            order.branch?.name ?? "—",
            <span key="total" className="whitespace-nowrap">{formatCurrency(order.totalAmount)}</span>,
            <div key="status" className="space-y-1">
              <Badge tone={order.status === "COMPLETED" ? "emerald" : order.status === "DRAFT" ? "amber" : "rose"}>{t(salesOrderStatusLabels[order.status])}</Badge>
              {order.status === "COMPLETED" && order.items?.some((item) => item.refundedQuantity > 0) ? <p className="text-xs font-semibold text-warning">{t("partialRefunded")}</p> : null}
            </div>,
            ...(canEdit ? [
              <div key="actions" className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {order.status === "DRAFT" ? <button type="button" disabled={busy} onClick={() => onAction(order, "COMPLETED")} className="min-h-11 font-semibold text-success hover:underline disabled:opacity-60">{t("approveOrder")}</button> : null}
                {order.status === "COMPLETED" ? <button id={`order-refund-${order.id}`} type="button" disabled={busy} aria-haspopup="dialog" onClick={() => onAction(order, "REFUNDED")} className="min-h-11 font-semibold text-warning hover:underline disabled:opacity-60">{t("recordRefund")}</button> : null}
                {canDelete ? <button id={`order-delete-${order.id}`} type="button" disabled={busy} aria-haspopup="dialog" onClick={() => onAction(order, "DELETE")} className="inline-flex min-h-11 items-center gap-1 font-semibold text-danger hover:underline disabled:opacity-60"><Trash2 size={14} aria-hidden="true" /> {t("delete")}</button> : null}
              </div>,
            ] : []),
          ])}
        />
      </ResourceState>
      <nav aria-label={t("orderPagination")} className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button type="button" aria-disabled={!previousAvailable} onClick={() => { if (previousAvailable) setPage(page - 1); }} className={`${orderSecondaryButton} aria-disabled:opacity-50`}>{t("previousPage")}</button>
        <span role="status" className="text-sm font-semibold text-foreground-secondary">{t("pageLabel")} {page}</span>
        <button type="button" aria-disabled={!nextAvailable} onClick={() => { if (nextAvailable) setPage(page + 1); }} className={`${orderSecondaryButton} aria-disabled:opacity-50`}>{t("nextPage")}</button>
      </nav>
    </Section>
  );
}
