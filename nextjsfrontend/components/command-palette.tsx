"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";
import {
  formatPrimaryShortcut,
  formatShortcutHint,
  getServerPlatformOs,
  readClientPlatformOs,
  subscribePlatformOs,
} from "@/lib/platform-shortcut";

const ROUTES: Array<{ href: string; labelKey: TranslationKey; ownerOnly?: boolean }> = [
  { href: "/dashboard", labelKey: "overview" },
  { href: "/dashboard/products", labelKey: "products" },
  { href: "/dashboard/stores", labelKey: "stores" },
  { href: "/dashboard/branch-performance", labelKey: "branchPerformance" },
  { href: "/dashboard/inventory", labelKey: "inventory" },
  { href: "/dashboard/inventory/counts", labelKey: "stockCounts" },
  { href: "/dashboard/purchases", labelKey: "purchases" },
  { href: "/dashboard/stock-movements", labelKey: "stockMovements" },
  { href: "/dashboard/customers", labelKey: "customers" },
  { href: "/dashboard/sales-orders", labelKey: "salesOrders" },
  { href: "/dashboard/cash-shifts", labelKey: "cashShifts" },
  { href: "/dashboard/expenses", labelKey: "expenses" },
  { href: "/dashboard/gift-cards", labelKey: "giftCards" },
  { href: "/dashboard/activity", labelKey: "activityHistory", ownerOnly: true },
  { href: "/dashboard/settings", labelKey: "settings" },
];

type EntityHit = { id: string; kind: string; title: string; subtitle: string; href: string };

export function CommandPalette() {
  const router = useRouter();
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<EntityHit[]>([]);
  const platformOs = useSyncExternalStore(
    subscribePlatformOs,
    readClientPlatformOs,
    getServerPlatformOs,
  );
  const openShortcut = formatPrimaryShortcut("K", platformOs);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
        setQuery("");
        setHits([]);
      } else if (event.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const term = query.trim();
    if (!open || term.length < 2 || !auth?.accessToken) {
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const scope = { storeId: activeStoreId || undefined, search: term, limit: 4 };
        const [products, orders, customers] = await Promise.all([
          api.products(auth.accessToken, scope, controller.signal).catch(() => []),
          api.salesOrders(auth.accessToken, scope, controller.signal).catch(() => []),
          api.customers(auth.accessToken, scope, controller.signal).catch(() => []),
        ]);
        if (cancelled) return;
        const next: EntityHit[] = [
          ...products.slice(0, 4).map((p) => ({
            id: `p-${p.id}`,
            kind: t("products"),
            title: p.name,
            subtitle: p.sku,
            href: "/dashboard/products",
          })),
          ...orders.slice(0, 4).map((o) => ({
            id: `o-${o.id}`,
            kind: t("salesOrders"),
            title: o.orderNumber,
            subtitle: o.status,
            href: "/dashboard/sales-orders",
          })),
          ...customers.slice(0, 4).map((c) => ({
            id: `c-${c.id}`,
            kind: t("customers"),
            title: c.name,
            subtitle: c.email ?? c.phone ?? "",
            href: "/dashboard/customers",
          })),
        ];
        setHits(next);
      } catch {
        if (!cancelled) setHits([]);
      }
    }, 220);
    return () => {
      controller.abort();
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, auth?.accessToken, activeStoreId, t]);

  const isOwner = auth?.user.role === "OWNER";
  const normalized = query.trim().toLowerCase();
  const visibleHits = normalized.length >= 2 ? hits : [];
  const matches = ROUTES.filter((item) => {
    if (item.ownerOnly && !isOwner) return false;
    if (!normalized) return true;
    return (
      t(item.labelKey).toLowerCase().includes(normalized) ||
      item.href.toLowerCase().includes(normalized)
    );
  });

  function navigate(href: string) {
    setOpen(false);
    setQuery("");
    setHits([]);
    router.push(href);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setQuery("");
          setHits([]);
        }}
        aria-label={t("commandPaletteTitle")}
        title={`${t("commandPaletteTitle")} (${openShortcut})`}
        className="hidden h-10 items-center gap-2 rounded-lg border border-ui-border bg-surface px-3 text-xs font-semibold text-foreground-secondary shadow-ui-control transition hover:bg-surface-muted md:inline-flex"
      >
        <Search size={14} aria-hidden="true" />
        <span>{t("quickSearch")}</span>
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-20">
          <button
            type="button"
            aria-label={t("close")}
            onClick={() => setOpen(false)}
            className="fixed inset-0 bg-black/45"
          />
          <dialog
            open
            aria-modal="true"
            aria-label={t("commandPaletteTitle")}
            className="relative z-10 m-0 w-full max-w-lg rounded-xl border border-ui-border bg-surface p-4 text-foreground shadow-2xl"
          >
            <input
              autoFocus
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const target = matches[0]?.href ?? visibleHits[0]?.href;
                  if (target) {
                    e.preventDefault();
                    navigate(target);
                  }
                }
              }}
              placeholder={t("commandPalettePlaceholder")}
              className="h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground"
            />
            <p className="mt-2 px-1 text-xs text-foreground-muted">
              {formatShortcutHint(t("commandPaletteShortcutHint"), "K", platformOs)}
            </p>
            <ul className="mt-3 max-h-80 divide-y divide-ui-border/60 overflow-y-auto">
              {matches.map((item) => (
                <li key={item.href}>
                  <button
                    type="button"
                    onClick={() => navigate(item.href)}
                    className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-semibold hover:bg-surface-muted"
                  >
                    <span>{t(item.labelKey)}</span>
                    <span className="font-mono text-xs text-foreground-secondary">{item.href}</span>
                  </button>
                </li>
              ))}
              {visibleHits.map((hit) => (
                <li key={hit.id}>
                  <button
                    type="button"
                    onClick={() => navigate(hit.href)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-surface-muted"
                  >
                    <span className="font-semibold text-foreground">{hit.title}</span>
                    <span className="text-foreground-secondary">
                      {hit.kind} {hit.subtitle ? `· ${hit.subtitle}` : ""}
                    </span>
                  </button>
                </li>
              ))}
              {!matches.length && !visibleHits.length ? (
                <li className="py-4 text-center text-xs text-foreground-secondary">{t("empty")}</li>
              ) : null}
            </ul>
          </dialog>
        </div>
      ) : null}
    </>
  );
}
