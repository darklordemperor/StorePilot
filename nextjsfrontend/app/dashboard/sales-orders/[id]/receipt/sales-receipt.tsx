"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ReceiptSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { Code39Barcode } from "@/components/code39-barcode";
import { PageAction } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { api, type SalesOrderDetail } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";
import styles from "./sales-receipt.module.css";

export function SalesReceipt({ id }: { id: string }) {
  const { t } = usePreferences();
  const loadOrder = useCallback((token: string) => api.salesOrder(token, encodeURIComponent(id)), [id]);
  const { data, error, isLoading, reload } = useApiResource(loadOrder);
  const completed = !isLoading && data?.status === "COMPLETED" ? data : null;

  return (
    <main className={`${styles.page} mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8`}>
      <nav
        aria-label={t("salesReceiptPrintLabel")}
        className={`${styles.controls} mb-4 flex flex-wrap items-center justify-between gap-3`}
      >
        <Link
          href="/dashboard/sales-orders"
          className="inline-flex min-h-11 items-center rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted"
        >
          {t("salesOrders")}
        </Link>
        {completed ? <PageAction onClick={() => window.print()}>{t("printSalesReceipt")}</PageAction> : null}
      </nav>
      <ResourceState
        skeleton={<ReceiptSkeleton />}
        isLoading={isLoading}
        error={error}
        isEmpty={!completed}
        emptyTitle={t("salesReceiptUnavailable")}
        emptyDescription={t("salesReceiptUnavailableDescription")}
        forbiddenTitle={t("forbidden")}
        forbiddenDescription={t("forbiddenDescription")}
        errorTitle={t("requestFailed")}
        retryLabel={t("retry")}
        onRetry={reload}
      >
        {completed ? <ReceiptDocument order={completed} /> : null}
      </ResourceState>
    </main>
  );
}

function ReceiptDocument({ order }: { order: SalesOrderDetail }) {
  const { language, t } = usePreferences();
  const [copiedLink, setCopiedLink] = useState(false);
  const title = t("salesReceipt");
  const merchant = order.store?.name;
  const soldAt =
    order.stockMovements.reduce<string | null>((first, movement) => {
      if (movement.type !== "SALE") return first;
      return first && first < movement.createdAt ? first : movement.createdAt;
    }, null) ?? order.createdAt;
  const storeTimeZone = order.store?.timezone || "Asia/Bangkok";
  const printedDate = new Intl.DateTimeFormat(language === "th" ? "th-TH" : "en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: storeTimeZone,
    timeZoneName: "short",
  }).format(new Date(soldAt));

  useEffect(() => {
    const previous = document.title;
    document.title = `${title} ${order.orderNumber}`;
    return () => {
      document.title = previous;
    };
  }, [title, order.orderNumber]);

  return (
    <article
      className={`${styles.sheet} rounded-lg border border-ui-border bg-surface px-4 py-6 shadow-ui-card sm:p-8`}
    >
      <header className={`${styles.receiptHeader} mb-5 border-b border-ui-border pb-5`}>
        <h1 className="text-2xl font-bold sm:text-3xl">{title}</h1>
        <p className="mt-2 wrap-anywhere text-lg font-bold">
          {merchant ?? order.branch?.name ?? "StorePilot"}
        </p>
        {merchant && order.branch && order.branch.name !== merchant ? (
          <p className="mt-1 wrap-anywhere text-sm">{order.branch.name}</p>
        ) : null}
        {order.branch?.address ? (
          <p
            className={`${styles.muted} mt-1 whitespace-pre-line wrap-anywhere text-sm text-foreground-secondary`}
          >
            {order.branch.address}
          </p>
        ) : null}
      </header>
      <dl className="mb-6 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
        <div className="min-w-0">
          <dt className={`${styles.muted} text-foreground-secondary`}>{t("salesReceiptNumber")}</dt>
          <dd className="mt-1 wrap-anywhere font-semibold">{order.orderNumber}</dd>
        </div>
        <div className="min-w-0">
          <dt className={`${styles.muted} text-foreground-secondary`}>{t("salesReceiptDate")}</dt>
          <dd className="mt-1 font-semibold">
            <time dateTime={soldAt}>{printedDate}</time>
          </dd>
        </div>
        {order.customer ? (
          <div className="min-w-0">
            <dt className={`${styles.muted} text-foreground-secondary`}>{t("customer")}</dt>
            <dd className="mt-1 wrap-anywhere font-semibold">{order.customer.name}</dd>
          </div>
        ) : null}
        {order.payments && order.payments.length > 0 ? (
          <div className="min-w-0">
            <dt className={`${styles.muted} text-foreground-secondary`}>{t("paymentMethod")}</dt>
            <dd className="mt-1 space-y-0.5 font-semibold">
              {order.payments.map((payment) => (
                <div key={payment.id} className="tabular-nums">
                  {payment.method}: {formatCurrency(payment.amount)}
                </div>
              ))}
            </dd>
          </div>
        ) : order.paymentMethod ? (
          <div className="min-w-0">
            <dt className={`${styles.muted} text-foreground-secondary`}>{t("paymentMethod")}</dt>
            <dd className="mt-1 font-semibold">{order.paymentMethod}</dd>
          </div>
        ) : null}
      </dl>
      <table
        className={`${styles.lines} w-full table-fixed border-collapse text-left text-xs tabular-nums sm:text-sm`}
      >
        <caption className="sr-only">{t("orderItems")}</caption>
        <colgroup>
          <col className="w-[40%]" />
          <col className="w-[12%]" />
          <col className="w-[23%]" />
          <col className="w-[25%]" />
        </colgroup>
        <thead className={`${styles.tableHeader} bg-surface-muted`}>
          <tr>
            <th scope="col">{t("product")}</th>
            <th scope="col" className="text-right">
              {t("quantity")}
            </th>
            <th scope="col" className="text-right">
              {t("unitPrice")}
            </th>
            <th scope="col" className="text-right">
              {t("lineTotal")}
            </th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr key={item.id}>
              <th scope="row" className="font-semibold">
                {item.product?.name ?? item.productId}
                {item.product?.sku ? (
                  <span
                    className={`${styles.muted} mt-1 block text-xs font-normal text-foreground-secondary`}
                  >
                    {item.product.sku}
                  </span>
                ) : null}
              </th>
              <td className="text-right">{item.quantity}</td>
              <td className="text-right">{formatCurrency(item.unitPrice)}</td>
              <td className="text-right">{formatCurrency(item.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {Number(order.discountAmount ?? 0) > 0 || Number(order.taxAmount ?? 0) > 0 ? (
            <>
              <tr className="text-sm">
                <th scope="row" colSpan={3} className="text-right font-normal">
                  {t("orderSubtotal")}
                </th>
                <td className="text-right">{formatCurrency(order.subtotal ?? order.totalAmount)}</td>
              </tr>
              {Number(order.discountAmount ?? 0) > 0 ? (
                <tr className="text-sm">
                  <th scope="row" colSpan={3} className="text-right font-normal">
                    {t("orderDiscount")}
                  </th>
                  <td className="text-right">-{formatCurrency(order.discountAmount)}</td>
                </tr>
              ) : null}
              {Number(order.taxAmount ?? 0) > 0 ? (
                <tr className="text-sm">
                  <th scope="row" colSpan={3} className="text-right font-normal">
                    {t("orderTaxAmount")}{order.taxInclusive ? ` (${t("taxIncluded")})` : ""}
                  </th>
                  <td className="text-right">{formatCurrency(order.taxAmount)}</td>
                </tr>
              ) : null}
            </>
          ) : null}
          <tr className="text-base font-bold">
            <th scope="row" colSpan={3} className="text-right">
              {t("total")}
            </th>
            <td className="text-right">{formatCurrency(order.totalAmount)}</td>
          </tr>
        </tfoot>
      </table>
      <Code39Barcode value={order.orderNumber} label={t("salesReceiptBarcode")} />
      {order.receiptToken ? (
        <div className="mt-4 border-t border-ui-border pt-3 text-center text-xs text-foreground-secondary">
          <div className="font-semibold">{t("publicReceiptLink")}</div>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            <Link
              href={`/receipt/${order.receiptToken}`}
              className="inline-block break-all font-mono text-primary underline"
            >
              /receipt/{order.receiptToken}
            </Link>
            <button
              type="button"
              onClick={() => {
                const url = `${window.location.origin}/receipt/${order.receiptToken}`;
                void navigator.clipboard?.writeText(url).then(() => {
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 2000);
                });
              }}
              className={`${styles.controls} rounded border border-control-border bg-surface px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-surface-muted`}
            >
              {copiedLink ? t("copied") : t("copyReceiptLink")}
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}
