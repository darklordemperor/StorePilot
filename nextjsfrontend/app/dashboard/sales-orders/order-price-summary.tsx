"use client";

import { usePreferences } from "@/components/app-preferences-provider";
import { formatCurrency } from "@/lib/dashboard-data";

/** Shows how an order's total is made up. */
export function OrderPriceSummary({ subtotal, discountAmount, taxAmount, taxRate, taxInclusive, totalAmount }: {
  subtotal: string | number;
  discountAmount: string | number;
  taxAmount: string | number;
  taxRate: string | number;
  taxInclusive?: boolean;
  totalAmount: string | number;
}) {
  const { t } = usePreferences();
  return (
    <dl aria-label={t("orderPrice")} className="space-y-1 rounded-md border border-ui-border bg-surface-muted p-3 text-sm tabular-nums">
      <div className="flex justify-between gap-2"><dt>{t("orderSubtotal")}</dt><dd>{formatCurrency(subtotal)}</dd></div>
      {Number(discountAmount) > 0 ? <div className="flex justify-between gap-2 text-danger"><dt>{t("orderDiscount")}</dt><dd>-{formatCurrency(discountAmount)}</dd></div> : null}
      {Number(taxAmount) > 0 ? <div className="flex justify-between gap-2"><dt>{t("orderTaxAmount")} ({Number(taxRate)}%{taxInclusive ? `, ${t("taxIncluded")}` : ""})</dt><dd>{formatCurrency(taxAmount)}</dd></div> : null}
      <div className="flex justify-between gap-2 border-t border-ui-border pt-1 font-bold"><dt>{t("total")}</dt><dd>{formatCurrency(totalAmount)}</dd></div>
    </dl>
  );
}
