"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import type { TranslationKey } from "@/lib/i18n";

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
  { href: "/dashboard/settings", labelKey: "settings", ownerOnly: true },
];

export function CommandPalette() {
  const router = useRouter();
  const { auth } = useAuth();
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
        setQuery("");
      } else if (event.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const isOwner = auth?.user.role === "OWNER";
  const normalized = query.trim().toLowerCase();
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
    router.push(href);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setQuery("");
        }}
        aria-label={t("commandPaletteTitle")}
        className="hidden h-10 items-center gap-2 rounded-lg border border-ui-border bg-surface px-3 text-xs font-semibold text-foreground-secondary shadow-ui-control hover:bg-surface-muted md:inline-flex"
      >
        <Search size={14} aria-hidden="true" />
        <span>Ctrl+K</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("commandPaletteTitle")}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 p-4 pt-20"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-ui-border bg-surface p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              autoFocus
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches[0]) {
                  e.preventDefault();
                  navigate(matches[0].href);
                }
              }}
              placeholder={t("commandPalettePlaceholder")}
              className="h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground"
            />
            <ul className="mt-3 max-h-72 divide-y divide-ui-border/60 overflow-y-auto">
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
              {!matches.length ? (
                <li className="py-4 text-center text-xs text-foreground-secondary">{t("empty")}</li>
              ) : null}
            </ul>
          </div>
        </div>
      ) : null}
    </>
  );
}
