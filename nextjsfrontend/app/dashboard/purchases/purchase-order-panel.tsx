"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { DetailsSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, ApiError, type PurchaseOrderDetail, type PurchaseQuantity } from "@/lib/api";
import { createClientReference } from "@/lib/client-reference";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import {
  purchaseFieldClass,
  purchaseSecondaryButton,
  PurchaseStatusBadge,
  usePurchasingResourceLabels,
} from "./purchasing-ui";

export function PurchaseOrderPanel({
  id,
  close,
  onReceived,
  created,
}: {
  id: string;
  close: () => void;
  onReceived: () => void;
  created: boolean;
}) {
  const { t } = usePreferences();
  const labels = usePurchasingResourceLabels();
  const load = useCallback((token: string) => api.purchaseOrder(token, id), [id]);
  const resource = useApiResource(load);
  const panel = useRef<HTMLDivElement>(null);
  const [update, setUpdate] = useState<PurchaseOrderDetail | null>(null);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  const order = update ?? resource.data;
  return (
    <div
      ref={panel}
      tabIndex={-1}
      aria-label={t("purchaseOrderDetails")}
    >
      <Section
        title={t("purchaseOrderDetails")}
        aside={
          <div className="flex flex-wrap gap-2">
            {order ? (
              <Link href={`/dashboard/purchases/${encodeURIComponent(order.id)}/print`} className={purchaseSecondaryButton}>
                {t("printPurchaseOrder")}
              </Link>
            ) : null}
            <button type="button" className={purchaseSecondaryButton} onClick={close}>
              {t("close")}
            </button>
          </div>
        }
      >
        {created ? (
          <p className="mb-3 text-sm font-semibold text-success" role="status">
            {t("purchaseOrderCreated")}
          </p>
        ) : null}
        <ResourceState
          skeleton={<DetailsSkeleton columns={6} />}
          {...labels}
          isLoading={!order && resource.isLoading}
          error={order ? null : resource.error}
          isEmpty={!order}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
          onRetry={resource.reload}
        >
          {order ? (
            <DeliveryForm
              order={order}
              onReceived={(updated) => {
                setUpdate(updated);
                onReceived();
              }}
            />
          ) : null}
        </ResourceState>
      </Section>
    </div>
  );
}

function DeliveryForm({
  order,
  onReceived,
}: {
  order: PurchaseOrderDetail;
  onReceived: (order: PurchaseOrderDetail) => void;
}) {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const [entered, setEntered] = useState<Record<string, string>>({});
  const [error, setError] = useState<Error | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [saved, setSaved] = useState(false);
  const [cancelledMessage, setCancelledMessage] = useState(false);
  const attempt = useRef<{ id: string; items: PurchaseQuantity[] } | null>(null);
  const canReceive = order.remainingQuantity > 0 && order.status !== "CANCELLED";
  const canCancel =
    canManage(auth?.user.role) &&
    (order.status === "ORDERED" || order.status === "PARTIALLY_RECEIVED");
  const isPartiallyReceived = order.status === "PARTIALLY_RECEIVED";
  const productNames = new Map(order.items.map((item) => [item.productId, item.product.name]));
  const hasEnteredQuantity = Object.values(entered).some((quantity) => Number(quantity) > 0);

  async function receive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || pending) return;
    const items = order.items
      .map(({ productId }) => ({ productId, quantity: Number(entered[productId] ?? 0) }))
      .filter((item) => item.quantity > 0);
    if (!items.length) return;
    setError(null);
    setPending(true);
    setSaved(false);
    try {
      const delivery = attempt.current ?? { id: createClientReference(), items };
      attempt.current = delivery;
      const updated = await api.receivePurchaseOrder(auth.accessToken, order.id, delivery.id, delivery.items);
      clearResourceCache("/purchase-orders", "/inventory-stock", "/stock-movements");
      setEntered({});
      setUnconfirmed(false);
      setSaved(true);
      attempt.current = null;
      onReceived(updated);
    } catch (failure) {
      const uncertain = Boolean(attempt.current) && (!(failure instanceof ApiError) || failure.status >= 500);
      if (!uncertain) attempt.current = null;
      setUnconfirmed(uncertain);
      setError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
    }
  }

  async function cancelOrder() {
    if (!auth || cancelling || pending) return;
    setError(null);
    setCancelling(true);
    setSaved(false);
    setCancelledMessage(false);
    try {
      const updated = await api.cancelPurchaseOrder(
        auth.accessToken,
        order.id,
        cancelReason.trim() || undefined,
      );
      clearResourceCache("/purchase-orders", "/activity");
      setCancelReason("");
      setCancelledMessage(true);
      onReceived(updated);
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="wrap-anywhere font-bold">{order.orderNumber}</h3>
          <p className="text-sm text-foreground-secondary">
            {order.supplier.name} · {order.branch.name} · {formatDateTime(order.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <PurchaseStatusBadge status={order.status} />
          <span className="font-bold tabular-nums">{formatCurrency(order.totalAmount)}</span>
        </div>
      </div>
      <form className="space-y-4" onSubmit={receive} aria-busy={pending}>
        <fieldset className="min-w-0" disabled={pending || unconfirmed}>
          <DataTable
            stackOnMobile
            columns={[
              t("product"),
              t("purchaseUnitCost"),
              t("purchaseQtyOrdered"),
              t("purchaseQtyReceived"),
              t("purchaseQtyRemaining"),
              ...(canReceive ? [t("purchaseQtyReceiveNow")] : []),
            ]}
            rows={order.items.map((item) => {
              const outstanding = item.quantity - item.receivedQuantity;
              return [
                <div key="product">
                  <strong>{item.product.name}</strong>
                  <p className="text-xs text-foreground-secondary">{item.product.sku}</p>
                </div>,
                formatCurrency(item.unitCost),
                item.quantity,
                item.receivedQuantity,
                outstanding,
                ...(canReceive
                  ? [
                      outstanding > 0 ? (
                        <input
                          key="quantity"
                          aria-label={`${t("purchaseQtyReceiveNow")} ${item.product.name}`}
                          className={`${purchaseFieldClass} mt-0 sm:max-w-28`}
                          type="number"
                          min="0"
                          max={outstanding}
                          step="1"
                          placeholder="0"
                          value={entered[item.productId] ?? ""}
                          onChange={(event) =>
                            setEntered((current) => ({ ...current, [item.productId]: event.target.value }))
                          }
                        />
                      ) : (
                        "—"
                      ),
                    ]
                  : []),
              ];
            })}
          />
        </fieldset>
        <RequestErrorNotice error={error} message={unconfirmed ? t("purchaseReceiptRetry") : undefined} />
        {saved ? (
          <p role="status" className="text-sm font-semibold text-success">
            {t("purchaseReceiptSaved")}
          </p>
        ) : null}
        {cancelledMessage ? (
          <p role="status" className="text-sm font-semibold text-success">
            {t("purchaseOrderCancelled")}
          </p>
        ) : null}
        {order.cancelReason ? (
          <p className="rounded-md border border-ui-border bg-surface-muted p-3 text-sm text-foreground-secondary">
            {order.cancelReason}
          </p>
        ) : null}
        {canReceive ? (
          <PageAction type="submit" disabled={pending || cancelling || !hasEnteredQuantity}>
            {t(pending ? "purchaseSaving" : "recordPurchaseReceipt")}
          </PageAction>
        ) : null}
      </form>
      {canCancel ? (
        <div className="space-y-3 border-t border-ui-border pt-4">
          <label className="block max-w-md text-sm font-semibold">
            {t("cancelPurchaseReason")}
            <input
              type="text"
              className={purchaseFieldClass}
              maxLength={500}
              value={cancelReason}
              disabled={cancelling || pending}
              onChange={(event) => setCancelReason(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-rose-200 bg-surface px-3 text-sm font-semibold text-danger shadow-ui-control hover:bg-danger-surface disabled:opacity-50 dark:border-rose-900"
            disabled={cancelling || pending}
            onClick={() => void cancelOrder()}
          >
            {t(isPartiallyReceived ? "shortClosePurchaseOrder" : "cancelPurchaseOrder")}
          </button>
        </div>
      ) : null}
      {order.receipts.length ? (
        <div className="space-y-3 border-t border-ui-border pt-4">
          <h3 className="text-sm font-bold">{t("purchaseReceiptHistory")}</h3>
          <ul className="space-y-2">
            {order.receipts.map((receipt) => (
              <li
                key={receipt.id}
                className="rounded-md border border-ui-border bg-surface-muted p-3 text-sm"
              >
                <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 font-semibold">
                  <span title={receipt.id} className="min-w-0 wrap-anywhere">
                    {t("purchaseReceiptReference")} <code>{receipt.id}</code>
                  </span>
                  <time dateTime={receipt.createdAt} className="text-foreground-secondary">
                    {formatDateTime(receipt.createdAt)}
                  </time>
                </div>
                <ul className="mt-1 text-foreground-secondary">
                  {receipt.items.map((item) => (
                    <li key={item.productId}>
                      {productNames.get(item.productId) ?? item.productId} × {item.quantity}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
