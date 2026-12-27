"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useLiveEvents } from "@/components/live-events-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { LoadingState, SkeletonBlock } from "@/components/skeleton";
import { useStoreContext } from "@/components/store-context-provider";
import { api, type OperationalAlertItem } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import type { TranslationKey } from "@/lib/i18n";
import { useApiResource } from "@/lib/use-api-resource";

export function AlertsBell() {
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const { connected: liveConnected, eventVersion } = useLiveEvents();
  const [open, setOpen] = useState(false);
  const load = useCallback(
    (token: string) => api.operationalAlerts(token, activeStoreId || undefined),
    [activeStoreId],
  );
  const { data, error, reload } = useApiResource(load);
  const total = data?.total ?? 0;

  /** The API sends English text, and its parts for other languages. */
  function describe(item: OperationalAlertItem) {
    const fill = (key: TranslationKey) =>
      t(key)
        .replace("{branch}", item.branch ?? "")
        .replace("{count}", String(item.quantity ?? 0))
        .replace("{amount}", formatCurrency(item.variance ?? 0));
    switch (item.type) {
      case "LOW_STOCK":
        return { title: item.title, detail: fill("alertLowStock") };
      case "TRANSFER_PENDING":
        return { title: fill("alertTransfers"), detail: t("alertTransfersHint") };
      case "STOCK_COUNT_REVIEW":
        return { title: fill("alertCounts"), detail: t("alertCountsHint") };
      default:
        return { title: fill("alertCashVariance"), detail: fill("alertCashVarianceDetail") };
    }
  }

  useEffect(() => {
    if (eventVersion > 0) {
      reload();
    }
  }, [eventVersion, reload]);

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={t("operationalAlerts")}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg border border-ui-border bg-surface text-foreground-secondary shadow-ui-control hover:bg-surface-muted"
      >
        <Bell size={18} aria-hidden="true" />
        {liveConnected ? (
          <span
            role="img"
            aria-label={t("liveConnected")}
            className="absolute bottom-1 right-1 h-2 w-2 rounded-full bg-emerald-500"
          />
        ) : null}
        {total > 0 ? (
          <span className="absolute -right-1 -top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-bold text-white">
            {total > 99 ? "99+" : total}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={t("operationalAlerts")}
          className="absolute right-0 z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-ui-border bg-surface p-3 shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between border-b border-ui-border pb-2">
            <span className="text-sm font-bold text-foreground">{t("operationalAlerts")}</span>
            {data ? <span className="text-xs font-semibold text-foreground-secondary">{total}</span> : null}
          </div>
          {error ? (
            <div className="space-y-2 py-2 text-xs">
              <RequestErrorNotice error={error} className="text-danger" />
              <button type="button" onClick={reload} className="min-h-9 rounded-md border border-ui-border px-3 font-semibold text-foreground hover:bg-surface-muted">
                {t("retry")}
              </button>
            </div>
          ) : !data ? (
            <LoadingState>
              <div className="space-y-2">
                <SkeletonBlock className="h-12" />
                <SkeletonBlock className="h-12" />
              </div>
            </LoadingState>
          ) : data.items.length ? (
            <ul className="max-h-72 space-y-2 overflow-y-auto">
              {data.items.map((item, idx) => (
                <li key={`${item.type}-${idx}`}>
                  <Link
                    href={item.href}
                    onClick={() => setOpen(false)}
                    className="block rounded-md border border-ui-border/70 bg-surface-muted/60 px-3 py-2 text-xs hover:bg-surface-muted"
                  >
                    <div className={`font-semibold ${item.severity === "danger" ? "text-danger" : "text-warning"}`}>
                      {describe(item).title}
                    </div>
                    <div className="mt-0.5 text-foreground-secondary">{describe(item).detail}</div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-3 text-center text-xs text-foreground-secondary">{t("noOperationalAlerts")}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
