"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api, API_BASE_URL } from "@/lib/api";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

export function AlertsBell() {
  const { t } = usePreferences();
  const { auth } = useAuth();
  const { activeStoreId } = useStoreContext();
  const [open, setOpen] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const load = useCallback(
    (token: string) => api.operationalAlerts(token, activeStoreId || undefined),
    [activeStoreId],
  );
  const { data, reload } = useApiResource(load);
  const total = data?.total ?? 0;

  useEffect(() => {
    const token = auth?.accessToken;
    if (!token) return;
    const controller = new AbortController();
    const qs = activeStoreId ? `?storeId=${encodeURIComponent(activeStoreId)}` : "";

    async function listen() {
      try {
        const response = await fetch(`${API_BASE_URL}/events/stream${qs}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) return;
        setLiveConnected(true);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (
            chunk.includes("SALE_COMPLETED") ||
            chunk.includes("CASH_SHIFT_CLOSED") ||
            chunk.includes("LOW_STOCK") ||
            chunk.includes("TRANSFER_APPROVED")
          ) {
            clearResourceCache("/statistics/alerts");
            reload();
          }
        }
      } catch {
        setLiveConnected(false);
      }
    }

    void listen();
    return () => {
      setLiveConnected(false);
      controller.abort();
    };
  }, [auth?.accessToken, activeStoreId, reload]);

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
            aria-label="Live"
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
            <span className="text-xs font-semibold text-foreground-secondary">{total}</span>
          </div>
          {data?.items.length ? (
            <ul className="max-h-72 space-y-2 overflow-y-auto">
              {data.items.map((item, idx) => (
                <li key={`${item.type}-${idx}`}>
                  <Link
                    href={item.href}
                    onClick={() => setOpen(false)}
                    className="block rounded-md border border-ui-border/70 bg-surface-muted/60 px-3 py-2 text-xs hover:bg-surface-muted"
                  >
                    <div className={`font-semibold ${item.severity === "danger" ? "text-danger" : "text-warning"}`}>
                      {item.title}
                    </div>
                    <div className="mt-0.5 text-foreground-secondary">{item.detail}</div>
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
