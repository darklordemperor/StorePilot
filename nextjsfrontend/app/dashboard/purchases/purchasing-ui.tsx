"use client";

import { usePreferences } from "@/components/app-preferences-provider";
import { Badge } from "@/components/dashboard-ui";
import type { PurchaseOrder } from "@/lib/api";

export const purchaseFieldClass =
  "mt-1 h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";
export const purchaseSecondaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted disabled:opacity-50";

export function usePurchasingResourceLabels() {
  const { t } = usePreferences();
  return {
    forbiddenTitle: t("forbidden"),
    forbiddenDescription: t("forbiddenDescription"),
    errorTitle: t("requestFailed"),
    retryLabel: t("retry"),
  };
}

export function PurchaseStatusBadge({ status }: { status: PurchaseOrder["status"] }) {
  const { t } = usePreferences();
  switch (status) {
    case "ORDERED":
      return <Badge tone="blue">{t("purchaseOrdered")}</Badge>;
    case "PARTIALLY_RECEIVED":
      return <Badge tone="amber">{t("purchasePartiallyReceived")}</Badge>;
    case "RECEIVED":
      return <Badge tone="emerald">{t("purchaseReceived")}</Badge>;
    case "CANCELLED":
      return <Badge tone="rose">{t("purchaseCancelled")}</Badge>;
  }
}
