"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { DetailsSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { Badge, DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { api } from "@/lib/api";
import type { SalesOrder, SalesOrderDetail, StockMovement, UpdateDraftItemsInput } from "@/lib/api";
import { formatCurrency, formatDateTime, movementQuantity } from "@/lib/dashboard-data";
import { salesOrderStatusLabels } from "@/lib/i18n";
import { useApiResource } from "@/lib/use-api-resource";
import { DraftGiftCardForm } from "./draft-gift-card-form";
import { DraftOrderEditor } from "./draft-order-editor";
import { OrderPriceSummary } from "./order-price-summary";
import { RefundItemsEditor } from "./refund-items-editor";

const movementTypes = {
  IN: "stockIn",
  OUT: "stockOut",
  ADJUSTMENT: "stockAdjustment",
  SALE: "stockSale",
  RETURN: "stockReturn",
} as const satisfies Record<StockMovement["type"], string>;

export function OrderDetailsPanel({ order, canManageOrder, canRemoveDraftItems, onDraftSaved, onRefundSaved, onClose }: {
  order: Pick<SalesOrder, "id" | "orderNumber">;
  canManageOrder: boolean;
  canRemoveDraftItems: boolean;
  onDraftSaved: () => void;
  onRefundSaved: () => void;
  onClose: () => void;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const titleId = useId();
  const orderNumberId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const loadOrder = useCallback((token: string) => api.salesOrder(token, order.id), [order.id]);
  const { data, error, isLoading, reload } = useApiResource(loadOrder);
  const [editingOrder, setEditingOrder] = useState<SalesOrderDetail | null>(null);
  const [savedOrder, setSavedOrder] = useState<SalesOrderDetail | null>(null);
  const [savedNotice, setSavedNotice] = useState<"draftSaved" | "giftCardSaved" | "refundSaved" | null>(null);
  const [issuedGiftCardCode, setIssuedGiftCardCode] = useState<string | null>(null);
  const [copiedGiftCode, setCopiedGiftCode] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const detail = savedOrder ?? data;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!dialog.open) dialog.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, []);

  function closeEditor() {
    setEditingOrder(null);
    closeButtonRef.current?.focus();
  }

  function reloadOrder() {
    closeEditor();
    setSavedOrder(null);
    setSavedNotice(null);
    setRefunding(false);
    reload();
  }

  async function saveDraft(input: UpdateDraftItemsInput) {
    if (!auth?.accessToken) throw new Error(t("requestFailed"));
    setIsSaving(true);
    try {
      const updatedOrder = await api.updateDraftItems(auth.accessToken, order.id, input);
      setSavedOrder(updatedOrder);
      setSavedNotice("draftSaved");
      closeEditor();
      onDraftSaved();
    } finally {
      setIsSaving(false);
    }
  }

  function saveGiftCard() {
    reloadOrder();
    setSavedNotice("giftCardSaved");
    onDraftSaved();
  }

  function closeRefund() {
    setRefunding(false);
    closeButtonRef.current?.focus();
  }

  function saveRefund(updated: SalesOrderDetail & { issuedGiftCardCode?: string }) {
    setSavedOrder(updated);
    setSavedNotice("refundSaved");
    setIssuedGiftCardCode(updated.issuedGiftCardCode ?? null);
    setCopiedGiftCode(false);
    closeRefund();
    onRefundSaved();
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} aria-describedby={orderNumberId} onClose={onClose} onCancel={(event) => { if (isSaving) event.preventDefault(); }} className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto overscroll-contain bg-surface text-foreground shadow-ui-feature backdrop:bg-black/45 sm:max-w-xl sm:border-l sm:border-ui-border lg:max-w-2xl">
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ui-border bg-surface p-4 shadow-ui-control sm:px-6">
        <div className="min-w-0">
          <h2 id={titleId} className="text-xl font-bold">{t("orderDetails")}</h2>
          <p id={orderNumberId} className="mt-1 break-all text-sm font-semibold text-foreground-secondary">{detail?.orderNumber ?? order.orderNumber}</p>
        </div>
        <button ref={closeButtonRef} type="button" aria-disabled={isSaving || undefined} onClick={() => { if (!isSaving) dialogRef.current?.close(); }} className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground-secondary shadow-ui-control hover:bg-surface-muted aria-disabled:opacity-50">
          {t("close")}
        </button>
      </header>

      <p role="status" className="sr-only">{isLoading && detail ? t("loading") : ""}</p>
      <div aria-busy={isLoading || isSaving} className="space-y-4 p-4 sm:p-6">
        {editingOrder ? (
          <DraftOrderEditor order={editingOrder} canRemove={canRemoveDraftItems} isSaving={isSaving} onSave={saveDraft} onCancel={closeEditor} onReload={reloadOrder} />
        ) : refunding && detail ? (
          <RefundItemsEditor order={detail} onSaved={saveRefund} onReload={reloadOrder} onCancel={closeRefund} onBusyChange={setIsSaving} />
        ) : <ResourceState
          skeleton={<DetailsSkeleton facts={6} />}
          isLoading={isLoading}
          error={error}
          isEmpty={!detail}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
          forbiddenTitle={t("forbidden")}
          forbiddenDescription={t("forbiddenDescription")}
          errorTitle={t("requestFailed")}
          retryLabel={t("retry")}
          onRetry={reload}
        >
          {detail ? (
            <>
              {savedNotice ? <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">{t(savedNotice)}</p> : null}
              {issuedGiftCardCode ? (
                <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/40 bg-success-surface px-3 py-2 text-sm font-medium text-success">
                  <span>
                    {t("issuedStoreCreditCode")}: <strong className="font-mono">{issuedGiftCardCode}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(issuedGiftCardCode).then(() => {
                        setCopiedGiftCode(true);
                        setTimeout(() => setCopiedGiftCode(false), 2000);
                      });
                    }}
                    className="rounded border border-control-border bg-surface px-2 py-0.5 text-xs font-semibold text-primary hover:bg-surface-muted"
                  >
                    {copiedGiftCode ? t("copied") : t("copyReceiptLink")}
                  </button>
                </div>
              ) : null}
              {canManageOrder && detail.status === "DRAFT" ? (
                <button type="button" onClick={() => setEditingOrder(detail)} className="inline-flex min-h-11 items-center rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted">
                  {t("editDraft")}
                </button>
              ) : null}
              {canManageOrder && detail.status === "DRAFT" && (detail.paymentMethod === "GIFT_CARD" || detail.payments?.some((payment) => payment.method === "GIFT_CARD")) ? (
                <DraftGiftCardForm order={detail} onSaved={saveGiftCard} onBusyChange={setIsSaving} />
              ) : null}
              {detail.status === "COMPLETED" ? (
                <div className="flex flex-wrap gap-2">
                  <PageAction href={`/dashboard/sales-orders/${detail.id}/receipt`}>{t("openSalesReceipt")}</PageAction>
                  {canManageOrder && detail.items.some((item) => item.refundedQuantity < item.quantity) ? <PageAction onClick={() => setRefunding(true)}>{t("refundSelectedItems")}</PageAction> : null}
                </div>
              ) : null}
              <OrderDetails order={detail} />
            </>
          ) : null}
        </ResourceState>}
      </div>
    </dialog>
  );
}

function OrderDetails({ order }: { order: SalesOrderDetail }) {
  const { t } = usePreferences();
  const productNames = new Map(order.items.map((item) => [item.productId, item.product?.name]));
  const movements = [...order.stockMovements].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const hasRefund = order.status === "REFUNDED" || order.items.some((item) => item.refundedQuantity > 0);

  return (
    <div className="space-y-4 [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-normal sm:[&_td]:px-4 sm:[&_th]:px-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-ui-border bg-surface-muted p-4 text-sm shadow-ui-control">
        <div className="min-w-0">
          <dt className="text-foreground-secondary">{t("status")}</dt>
          <dd className="mt-1"><Badge tone={order.status === "COMPLETED" ? (hasRefund ? "amber" : "emerald") : order.status === "DRAFT" ? "amber" : "slate"}>{t(order.status === "COMPLETED" && hasRefund ? "partialRefunded" : salesOrderStatusLabels[order.status])}</Badge></dd>
        </div>
        <div className="min-w-0">
          <dt className="text-foreground-secondary">{t("total")}</dt>
          <dd className="mt-1 break-all text-xl font-bold tabular-nums">{formatCurrency(order.totalAmount)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-foreground-secondary">{t("branch")}</dt>
          <dd className="mt-1 font-semibold wrap-break-word">{order.branch?.name ?? "—"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-foreground-secondary">{t("customer")}</dt>
          <dd className="mt-1 font-semibold wrap-break-word">{order.customer?.name ?? t("noCustomer")}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-foreground-secondary">{t("time")}</dt>
          <dd className="mt-1 font-semibold"><time dateTime={order.createdAt}>{formatDateTime(order.createdAt)}</time></dd>
        </div>
        {order.payments && order.payments.length > 0 ? (
          <div className="col-span-2">
            <dt className="text-foreground-secondary">{t("paymentMethod")}</dt>
            <dd className="mt-1 flex flex-wrap gap-2">
              {order.payments.filter((payment) => Number(payment.amount) > 0).map((payment) => (
                <Badge key={payment.id} tone="blue">
                  {payment.method} · {formatCurrency(payment.amount)}
                </Badge>
              ))}
            </dd>
          </div>
        ) : null}
        {hasRefund ? <div><dt className="text-foreground-secondary">{t("refundAmount")}</dt><dd className="mt-1 font-semibold">{formatCurrency(order.status === "REFUNDED" ? order.totalAmount : order.refundedAmount)}</dd></div> : null}
      </dl>

      <Section title={t("orderItems")}>
        {order.items.length ? (
          <DataTable
            columns={[t("product"), t("quantity"), t("unitPrice"), t("lineTotal")]}
            rows={order.items.map((item) => [
              <span key="product" className="wrap-anywhere">{item.product?.name ?? item.productId}</span>,
              item.quantity,
              formatCurrency(item.unitPrice),
              formatCurrency(item.lineTotal),
            ])}
          />
        ) : <p className="text-sm text-foreground-secondary">{t("empty")}</p>}
        <div className="mt-3">
          <OrderPriceSummary subtotal={order.subtotal ?? order.totalAmount} discountAmount={order.discountAmount ?? 0} taxAmount={order.taxAmount ?? 0} taxRate={order.taxRate ?? 0} taxInclusive={order.taxInclusive} totalAmount={order.totalAmount} />
        </div>
      </Section>

      {order.refunds?.length ? (
        <Section title={t("refundHistory")}>
          <ul className="space-y-3">
            {order.refunds.map((refund) => (
              <li key={refund.id} className="min-w-0 rounded-md border border-ui-border bg-surface-muted p-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2 font-semibold"><span>{formatDateTime(refund.createdAt)}</span><span>{formatCurrency(refund.amount)}</span></div>
                <p className="mt-1 wrap-anywhere text-xs text-foreground-secondary">{t("refundReference")} <code>{refund.id}</code></p>
                <ul className="mt-1 text-foreground-secondary">{refund.items.map((item) => <li key={item.id}>{productNames.get(item.productId) ?? item.productId} × {item.quantity}</li>)}</ul>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title={t("movementLedger")}>
        {movements.length ? (
          <DataTable
            columns={[t("product"), t("type"), t("quantity"), t("time")]}
            rows={movements.map((movement) => [
              <span key="product" className="wrap-anywhere">{productNames.get(movement.productId) ?? movement.productId}</span>,
              t(movementTypes[movement.type]),
              movementQuantity(movement),
              <time key="time" dateTime={movement.createdAt}>{formatDateTime(movement.createdAt)}</time>,
            ])}
          />
        ) : <p className="text-sm text-foreground-secondary">{t("noOrderMovements")}</p>}
      </Section>
    </div>
  );
}
