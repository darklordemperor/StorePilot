"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { Badge, DataTable, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { api } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";
import { customerButton, useCustomerResourceLabels } from "./customer-ui";

const pageSize = 10;

export function CustomerPurchasePanel({
  customer,
  onClose,
}: {
  customer: { id: string; name: string };
  onClose: () => void;
}) {
  const { t } = usePreferences();
  const labels = useCustomerResourceLabels();
  const [page, setPage] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const customerId = customer.id;
  const load = useCallback(
    (token: string) => api.customerPurchases(token, customerId, { limit: pageSize, offset: page * pageSize }),
    [customerId, page],
  );
  const history = useApiResource(load);

  useEffect(() => {
    const panel = dialog.current;
    if (panel && !panel.open) panel.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      onClose={onClose}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto overscroll-contain bg-surface text-foreground shadow-ui-feature backdrop:bg-black/45 sm:max-w-3xl sm:border-l sm:border-ui-border"
    >
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-ui-border bg-surface p-4 shadow-ui-control sm:px-6">
        <div className="min-w-0">
          <h2 id={title} className="text-xl font-bold">
            {t("customerPurchaseHistory")}
          </h2>
          <p className="mt-1 wrap-anywhere text-sm font-semibold text-foreground-secondary">
            {history.data?.customer.name ?? customer.name}
          </p>
        </div>
        <button type="button" className={customerButton} onClick={() => dialog.current?.close()}>
          {t("close")}
        </button>
      </header>
      <div className="space-y-4 p-4 sm:p-6">
        {history.data ? (
          <dl className="grid gap-3 rounded-lg border border-ui-border bg-surface-muted p-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-foreground-secondary">{t("customerStore")}</dt>
              <dd className="mt-1 font-bold">{history.data.customer.store.name}</dd>
            </div>
            <div>
              <dt className="text-foreground-secondary">{t("customerPurchaseCount")}</dt>
              <dd className="mt-1 font-bold">{history.data.purchases}</dd>
            </div>
            <div>
              <dt className="text-foreground-secondary">{t("customerNetSpend")}</dt>
              <dd className="mt-1 font-bold">{formatCurrency(history.data.netSpend)}</dd>
            </div>
          </dl>
        ) : null}
        <Section title={t("salesOrders")}>
          <ResourceState
            {...labels}
            isLoading={history.isLoading}
            error={history.error}
            isEmpty={!history.data?.items.length}
            emptyTitle={t("customerNoPurchases")}
            emptyDescription={t("customerNoPurchasesDescription")}
            onRetry={history.reload}
          >
            <DataTable
              stackOnMobile
              columns={[t("order"), t("branch"), t("status"), t("total"), t("refundAmount"), t("orderItems")]}
              rows={(history.data?.items ?? []).map((order) => [
                <div key="order">
                  <strong>{order.orderNumber}</strong>
                  <time dateTime={order.createdAt} className="block text-xs text-foreground-secondary">
                    {formatDateTime(order.createdAt)}
                  </time>
                </div>,
                order.branch.name,
                <Badge
                  key="status"
                  tone={
                    order.status === "REFUNDED"
                      ? "rose"
                      : order.items.some((item) => item.refundedQuantity > 0)
                        ? "amber"
                        : "emerald"
                  }
                >
                  {t(
                    order.status === "REFUNDED"
                      ? "orderRefunded"
                      : order.items.some((item) => item.refundedQuantity > 0)
                        ? "partialRefunded"
                        : "completed",
                  )}
                </Badge>,
                formatCurrency(order.totalAmount),
                formatCurrency(order.refundedAmount),
                order.items.length ? (
                  <details key="items">
                    <summary className="cursor-pointer text-primary">
                      {t("orderItems")} ({order.items.length})
                    </summary>
                    <ul className="mt-2 space-y-2 text-xs text-foreground-secondary">
                      {order.items.map((item) => (
                        <li key={item.id}>
                          <strong>{item.product.name}</strong> × {item.quantity}
                          {item.refundedQuantity ? (
                            <span className="block">
                              {t("refundHistoryUnits")} {item.refundedQuantity}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  "—"
                ),
              ])}
            />
          </ResourceState>
          {page > 0 || (history.data?.total ?? 0) > pageSize ? (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className={customerButton}
                disabled={page === 0 || history.isLoading}
                onClick={() => setPage((current) => current - 1)}
              >
                {t("previousPage")}
              </button>
              <button
                type="button"
                className={customerButton}
                disabled={history.isLoading || (page + 1) * pageSize >= (history.data?.total ?? 0)}
                onClick={() => setPage((current) => current + 1)}
              >
                {t("nextPage")}
              </button>
            </div>
          ) : null}
        </Section>
      </div>
    </dialog>
  );
}
