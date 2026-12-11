"use client";

import Link from "next/link";
import { use, useCallback } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { Code39Barcode } from "@/components/code39-barcode";
import { PageAction } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";
import styles from "../../../../sales-orders/[id]/receipt/sales-receipt.module.css";

export default function StockTransferPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t } = usePreferences();
  const load = useCallback(async (token: string) => {
    const list = await api.stockTransfers(token, { limit: 100 });
    return list.find((item) => item.id === id) ?? null;
  }, [id]);
  const { data: transfer, error, isLoading, reload } = useApiResource(load);

  return (
    <main className={`${styles.page} mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8`}>
      <nav aria-label={t("printTransferSlip")} className={`${styles.controls} mb-4 flex flex-wrap items-center justify-between gap-3`}>
        <Link
          href="/dashboard/inventory"
          className="inline-flex min-h-11 items-center rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted"
        >
          {t("inventory")}
        </Link>
        {transfer ? <PageAction onClick={() => window.print()}>{t("printTransferSlip")}</PageAction> : null}
      </nav>
      <ResourceState
        isLoading={isLoading}
        error={error}
        isEmpty={!transfer}
        emptyTitle={t("noTransfers")}
        emptyDescription={t("noTransfersDescription")}
        forbiddenTitle={t("forbidden")}
        forbiddenDescription={t("forbiddenDescription")}
        errorTitle={t("requestFailed")}
        retryLabel={t("retry")}
        onRetry={reload}
      >
        {transfer ? (
          <article className={`${styles.sheet} rounded-lg border border-ui-border bg-surface px-4 py-6 shadow-ui-card sm:p-8`}>
            <header className={`${styles.receiptHeader} mb-5 border-b border-ui-border pb-5`}>
              <h1 className="text-2xl font-bold sm:text-3xl">{t("transferPackingSlip")}</h1>
              <p className="mt-2 font-mono text-sm font-bold">{transfer.id}</p>
            </header>
            <dl className="mb-6 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-foreground-secondary">{t("transferSource")}</dt>
                <dd className="mt-1 font-semibold">{transfer.sourceBranch.name}</dd>
              </div>
              <div>
                <dt className="text-foreground-secondary">{t("transferDestination")}</dt>
                <dd className="mt-1 font-semibold">{transfer.destinationBranch.name}</dd>
              </div>
              <div>
                <dt className="text-foreground-secondary">{t("status")}</dt>
                <dd className="mt-1 font-semibold">{transfer.status}</dd>
              </div>
              <div>
                <dt className="text-foreground-secondary">{t("time")}</dt>
                <dd className="mt-1 font-semibold">{formatDateTime(transfer.createdAt)}</dd>
              </div>
            </dl>
            <table className={`${styles.lines} w-full border-collapse text-left text-xs tabular-nums sm:text-sm`}>
              <thead className={`${styles.tableHeader} bg-surface-muted`}>
                <tr>
                  <th scope="col">{t("product")}</th>
                  <th scope="col" className="text-right">{t("quantity")}</th>
                </tr>
              </thead>
              <tbody>
                {transfer.items.map((item) => (
                  <tr key={item.productId}>
                    <th scope="row" className="font-semibold">
                      {item.product.name}
                      <span className="mt-0.5 block text-xs font-normal text-foreground-secondary">{item.product.sku}</span>
                    </th>
                    <td className="text-right">{item.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Code39Barcode value={`TR-${transfer.id.slice(0, 8)}`} label={t("transferReference")} />
          </article>
        ) : null}
      </ResourceState>
    </main>
  );
}
