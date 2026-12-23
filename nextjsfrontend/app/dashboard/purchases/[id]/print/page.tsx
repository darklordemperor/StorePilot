"use client";

import Link from "next/link";
import { use, useCallback } from "react";
import { ReceiptSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { Code39Barcode } from "@/components/code39-barcode";
import { PageAction } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { api } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";
import styles from "../../../sales-orders/[id]/receipt/sales-receipt.module.css";

export default function PurchaseOrderPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t } = usePreferences();
  const load = useCallback((token: string) => api.purchaseOrder(token, encodeURIComponent(id)), [id]);
  const { data: order, error, isLoading, reload } = useApiResource(load);

  return (
    <main className={`${styles.page} mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8`}>
      <nav aria-label={t("printPurchaseOrder")} className={`${styles.controls} mb-4 flex flex-wrap items-center justify-between gap-3`}>
        <Link
          href="/dashboard/purchases"
          className="inline-flex min-h-11 items-center rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted"
        >
          {t("purchases")}
        </Link>
        {order ? <PageAction onClick={() => window.print()}>{t("printPurchaseOrder")}</PageAction> : null}
      </nav>
      <ResourceState
        skeleton={<ReceiptSkeleton />}
        isLoading={isLoading}
        error={error}
        isEmpty={!order}
        emptyTitle={t("empty")}
        emptyDescription={t("emptyDescription")}
        forbiddenTitle={t("forbidden")}
        forbiddenDescription={t("forbiddenDescription")}
        errorTitle={t("requestFailed")}
        retryLabel={t("retry")}
        onRetry={reload}
      >
        {order ? (
          <article className={`${styles.sheet} rounded-lg border border-ui-border bg-surface px-4 py-6 shadow-ui-card sm:p-8`}>
            <header className={`${styles.receiptHeader} mb-5 border-b border-ui-border pb-5`}>
              <h1 className="text-2xl font-bold sm:text-3xl">{t("purchaseOrders")}</h1>
              <p className="mt-2 text-lg font-bold">{order.orderNumber}</p>
              <p className="mt-1 text-sm text-foreground-secondary">{order.branch.name}</p>
            </header>
            <dl className="mb-6 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-foreground-secondary">{t("supplier")}</dt>
                <dd className="mt-1 font-semibold">{order.supplier.name}</dd>
              </div>
              <div>
                <dt className="text-foreground-secondary">{t("status")}</dt>
                <dd className="mt-1 font-semibold">{order.status}</dd>
              </div>
              <div>
                <dt className="text-foreground-secondary">{t("time")}</dt>
                <dd className="mt-1 font-semibold">{formatDateTime(order.createdAt)}</dd>
              </div>
            </dl>
            <table className={`${styles.lines} w-full border-collapse text-left text-xs tabular-nums sm:text-sm`}>
              <thead className={`${styles.tableHeader} bg-surface-muted`}>
                <tr>
                  <th scope="col">{t("product")}</th>
                  <th scope="col" className="text-right">{t("quantity")}</th>
                  <th scope="col" className="text-right">{t("unitPrice")}</th>
                  <th scope="col" className="text-right">{t("lineTotal")}</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.productId}>
                    <th scope="row" className="font-semibold">
                      {item.product.name}
                      <span className="mt-0.5 block text-xs font-normal text-foreground-secondary">{item.product.sku}</span>
                    </th>
                    <td className="text-right">{item.quantity}</td>
                    <td className="text-right">{formatCurrency(item.unitCost)}</td>
                    <td className="text-right">{formatCurrency(Number(item.unitCost) * item.quantity)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="text-base font-bold">
                  <th scope="row" colSpan={3} className="text-right">{t("total")}</th>
                  <td className="text-right">{formatCurrency(order.totalAmount)}</td>
                </tr>
              </tfoot>
            </table>
            <Code39Barcode value={order.orderNumber} label={t("purchaseOrderNumber")} />
          </article>
        ) : null}
      </ResourceState>
    </main>
  );
}
