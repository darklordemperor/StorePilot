"use client";

import { usePreferences } from "@/components/app-preferences-provider";

const buttonClass = "inline-flex min-h-11 items-center rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-primary shadow-ui-control hover:bg-surface-muted aria-disabled:opacity-50";

/** Buttons for the page before and after this one. Pages count from 0. */
export function Pager({ label, page, hasMore, isLoading, onChange }: {
  label: string;
  page: number;
  hasMore: boolean;
  isLoading: boolean;
  onChange: (page: number) => void;
}) {
  const { t } = usePreferences();
  const canGoBack = page > 0 && !isLoading;
  const canGoOn = hasMore && !isLoading;
  if (!page && !hasMore && !isLoading) return null;
  return (
    <nav aria-label={label} className="mt-4 flex flex-wrap items-center justify-between gap-2">
      {/* aria-disabled keeps the focus here while the next page loads. */}
      <button type="button" aria-disabled={!canGoBack} onClick={() => { if (canGoBack) onChange(page - 1); }} className={buttonClass}>{t("previousPage")}</button>
      <span role="status" className="text-sm font-semibold text-foreground-secondary">{t("pageLabel")} {page + 1}</span>
      <button type="button" aria-disabled={!canGoOn} onClick={() => { if (canGoOn) onChange(page + 1); }} className={buttonClass}>{t("nextPage")}</button>
    </nav>
  );
}
