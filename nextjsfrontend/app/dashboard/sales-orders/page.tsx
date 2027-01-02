"use client";

import { StoreWorkspaceLoading } from "@/components/store-workspace-loading";
import { Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { CardsSkeleton, FormSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useLiveEvents } from "@/components/live-events-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { DashboardShell } from "@/components/dashboard-shell";
import { EmptyState, PageAction, Section, StatCard } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { api, ApiError, type CreateSalesOrderInput, type SalesOrder } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { focusFormField } from "@/lib/focus-form-field";
import { canCreateSales, canDeleteOwnerOnly, canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { NewOrderEditor } from "./new-order-editor";
import { OrderActionDialog, type OrderConfirmation } from "./order-action-dialog";
import type { OrderDetailsPanel as DetailsComponent } from "./order-details-panel";
import { OrderQueue, type OrderAction } from "./order-queue";

const LinkedDetails = lazy(async () => ({ default: (await import("./order-details-panel")).OrderDetailsPanel }));

export default function SalesOrdersPage() {
  const { activeStoreId, loadingStores } = useStoreContext();
  if (loadingStores) return <StoreWorkspaceLoading title="salesOrders" description="salesOrdersDescription" />;
  return <SalesOrdersWorkspace key={activeStoreId} />;
}

function SalesOrdersWorkspace() {
  const linkedId = useSearchParams().get("orderId");
  const { auth, refresh } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const { revisions } = useLiveEvents();
  const canCreate = canCreateSales(auth?.user.role);
  const canEdit = canManage(auth?.user.role);
  const canDelete = canDeleteOwnerOnly(auth?.user.role);
  const orderNumber = useRef<HTMLInputElement>(null);
  const queueSearch = useRef<HTMLInputElement>(null);
  const [revision, setRevision] = useState(0);
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const [OrderDetailsPanel, setPanel] = useState<typeof DetailsComponent | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<SalesOrder | null>(null);
  const [confirmation, setConfirmation] = useState<OrderConfirmation | null>(null);
  const [creating, setCreating] = useState(false);
  const [approving, setApproving] = useState(false);
  const [queueError, setQueueError] = useState<ApiError | string>("");
  const loadScopedCatalog = useCallback(
    async (token: string) => {
      const [stores, branches] = await Promise.all([api.stores(token), api.branches(token)]);
      const filteredBranches = activeStoreId
        ? branches.filter((branch) => branch.storeId === activeStoreId)
        : branches;
      return { stores, branches: filteredBranches };
    },
    [activeStoreId],
  );
  // Keep the editor mounted while the same user renews a session.
  const catalog = useApiResource(loadScopedCatalog, undefined, true);
  const stockRevision = `${inventoryRevision}:${revisions.SALE_COMPLETED}:${revisions.TRANSFER_APPROVED}`;
  const summary = useApiResource(api.salesOrderSummary, `${revision}:${revisions.SALE_COMPLETED}`);
  const count = summary.data?.completedCount ?? 0;
  const total = Number(summary.data?.completedTotal ?? 0);

  function refreshOrders(stockChanged: boolean) {
    clearResourceCache("/sales-orders");
    setRevision((current) => current + 1);
    if (stockChanged) {
      clearResourceCache("/inventory-stock", "/stock-movements", "/statistics", "/customers/directory");
      setInventoryRevision((current) => current + 1);
    }
  }

  async function viewOrder(order: SalesOrder) {
    setQueueError("");
    setSelectedOrder(order);
    if (OrderDetailsPanel) return;
    try {
      const panel = await import("./order-details-panel");
      setPanel(() => panel.OrderDetailsPanel);
    } catch {
      setSelectedOrder(null);
      setQueueError(t("requestFailed"));
    }
  }

  function focusOrder(id: string) {
    (document.getElementById(`order-link-${id}`) ?? queueSearch.current)?.focus();
  }

  function closeDetails() {
    if (!selectedOrder) return;
    setSelectedOrder(null);
    focusOrder(selectedOrder.id);
  }

  async function createOrder(input: CreateSalesOrderInput) {
    if (!auth?.accessToken) throw new Error(t("requestFailed"));
    setCreating(true);
    try {
      await api.createSalesOrder(auth.accessToken, input);
      refreshOrders(input.status !== "DRAFT");
    } catch (failure) {
      // Renew the session but never replay a checkout or payment implicitly.
      // The editor retains its idempotency key for an explicit resubmission.
      if (failure instanceof ApiError && failure.status === 401) {
        await refresh().catch(() => null);
      }
      throw failure;
    } finally {
      setCreating(false);
    }
  }

  async function changeOrder(order: SalesOrder, action: OrderAction) {
    if (!auth?.accessToken) throw new Error(t("requestFailed"));
    if (action === "DELETE") await api.deleteSalesOrder(auth.accessToken, order.id);
    else await api.updateSalesOrder(auth.accessToken, order.id, { status: action });
    refreshOrders(action !== "DELETE" || order.status === "COMPLETED");
  }

  async function actOnOrder(order: SalesOrder, action: OrderAction) {
    setQueueError("");
    if (action !== "COMPLETED") {
      setConfirmation({ order, action });
      return;
    }
    setApproving(true);
    try {
      await changeOrder(order, action);
    } catch (failure) {
      const needsGiftCard = failure instanceof ApiError && failure.code === "GIFT_CARD_REQUIRED";
      setQueueError(needsGiftCard ? t("draftGiftCardMissing") : failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setApproving(false);
    }
  }

  function closeConfirmation() {
    if (!confirmation) return;
    setConfirmation(null);
    const { order, action } = confirmation;
    requestAnimationFrame(() => {
      const trigger = document.getElementById(`order-${action === "DELETE" ? "delete" : "refund"}-${order.id}`);
      if (trigger) trigger.focus();
      else focusOrder(order.id);
    });
  }

  const resourceLabels = {
    emptyTitle: t("empty"), emptyDescription: t("emptyDescription"),
    forbiddenTitle: t("forbidden"), forbiddenDescription: t("forbiddenDescription"),
    errorTitle: t("requestFailed"), retryLabel: t("retry"),
  };
  const busy = creating || approving || Boolean(confirmation);

  return (
    <DashboardShell title={t("salesOrders")} description={t("salesOrdersDescription")} action={canCreate ? (
      <PageAction disabled={!catalog.data || busy} onClick={() => focusFormField(orderNumber.current)}><Plus size={16} aria-hidden="true" /> {t("newOrder")}</PageAction>
    ) : null}>
      <ResourceState skeleton={<CardsSkeleton count={3} className="grid gap-4 sm:grid-cols-3" />} {...resourceLabels} isLoading={summary.isLoading && !summary.data} error={summary.error} isEmpty={!summary.data} onRetry={summary.reload}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 [&>*:first-child]:col-span-2 sm:[&>*:first-child]:col-span-1">
          <StatCard label={t("salesAfterRefunds")} value={formatCurrency(total)} change={t("completed")} tone="emerald" />
          <StatCard label={t("averageOrder")} value={formatCurrency(count ? total / count : 0)} change={String(count)} tone="blue" />
          <StatCard label={t("draft")} value={String(summary.data?.draftCount ?? 0)} change={t("status")} tone="amber" />
        </div>
      </ResourceState>
      <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <OrderQueue branches={catalog.data?.branches ?? []} stores={catalog.data?.stores ?? []} searchField={queueSearch} canEdit={canEdit} canDelete={canDelete} revision={revision} busy={busy} actionError={queueError} onView={viewOrder} onAction={actOnOrder} />
        {canCreate && catalog.data ? (
          <NewOrderEditor stores={catalog.data.stores} branches={catalog.data.branches.filter((branch) => !branch.archivedAt)} stockRevision={stockRevision} orderNumberRef={orderNumber} busy={busy || catalog.isLoading} saving={creating} onCreate={createOrder} />
        ) : (
          <Section title={t("createOrder")}>
            {canCreate ? <ResourceState skeleton={<FormSkeleton fields={6} />} {...resourceLabels} isLoading={catalog.isLoading} error={catalog.error} isEmpty onRetry={catalog.reload}>{null}</ResourceState> : <EmptyState title={t("readOnly")} description={t("forbiddenDescription")} />}
          </Section>
        )}
      </div>
      {canEdit && linkedId && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(linkedId) && (
        <Suspense fallback={<p role="status">{t("loading")}</p>}>
          <LinkedDetails key={auth?.user.id + linkedId} order={{ id: linkedId, orderNumber: "" }}
          canManageOrder={canEdit} canRemoveDraftItems={canDelete}
          onDraftSaved={() => refreshOrders(false)} onRefundSaved={() => refreshOrders(true)}
          onClose={() => window.history.replaceState(null, "", window.location.pathname)} />
        </Suspense>
      )}
      {selectedOrder && !OrderDetailsPanel ? <p role="status">{t("loading")}</p> : null}
      {selectedOrder && OrderDetailsPanel ? <OrderDetailsPanel key={selectedOrder.id} order={selectedOrder} canManageOrder={canEdit} canRemoveDraftItems={canDelete} onDraftSaved={() => refreshOrders(false)} onRefundSaved={() => refreshOrders(true)} onClose={closeDetails} /> : null}
      {confirmation ? <OrderActionDialog confirmation={confirmation} onConfirm={() => changeOrder(confirmation.order, confirmation.action)} onClose={closeConfirmation} /> : null}
    </DashboardShell>
  );
}
