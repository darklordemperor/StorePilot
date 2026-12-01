"use client";

import { usePreferences } from "@/components/app-preferences-provider";
import { Badge } from "@/components/dashboard-ui";
import type { StockCount } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";

export const countField =
  "mt-1 min-h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";
export const countSecondaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted disabled:opacity-50";

export const countStatuses = {
  COUNTING: { key: "stockCountCounting", tone: "blue" },
  PENDING_REVIEW: { key: "stockCountPending", tone: "amber" },
  RECONCILED: { key: "stockCountReconciled", tone: "emerald" },
  RECOUNT_REQUIRED: { key: "stockCountRecount", tone: "rose" },
} satisfies Record<
  StockCount["status"],
  { key: TranslationKey; tone: "blue" | "amber" | "emerald" | "rose" }
>;

export function StockCountStatus({ status }: { status: StockCount["status"] }) {
  const { t } = usePreferences();
  const { key, tone } = countStatuses[status];
  return <Badge tone={tone}>{t(key)}</Badge>;
}

export function useStockCountResourceLabels() {
  const { t } = usePreferences();
  return {
    emptyTitle: t("stockCountEmpty"),
    emptyDescription: t("stockCountEmptyDescription"),
    forbiddenTitle: t("forbidden"),
    forbiddenDescription: t("forbiddenDescription"),
    errorTitle: t("requestFailed"),
    retryLabel: t("retry"),
  };
}
