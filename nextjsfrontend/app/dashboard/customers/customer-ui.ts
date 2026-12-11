"use client";

import { usePreferences } from "@/components/app-preferences-provider";

export const customerField =
  "mt-1 h-11 w-full min-w-0 rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";
export const customerButton =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted disabled:opacity-50";

export function useCustomerResourceLabels() {
  const { t } = usePreferences();
  return {
    forbiddenTitle: t("forbidden"),
    forbiddenDescription: t("forbiddenDescription"),
    errorTitle: t("requestFailed"),
    retryLabel: t("retry"),
  };
}
