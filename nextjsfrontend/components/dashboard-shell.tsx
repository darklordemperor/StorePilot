"use client";

import {
  BarChart3,
  Boxes,
  Building2,
  Gift,
  History,
  LayoutDashboard,
  LogOut,
  Package,
  ReceiptText,
  Receipt,
  Settings,
  ShoppingCart,
  Shuffle,
  Users,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertsBell } from "@/components/alerts-bell";
import { AppChromeControls } from "@/components/app-chrome-controls";
import { CommandPalette } from "@/components/command-palette";
import { ProtectedRoute } from "@/components/protected-route";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { canAdminUsers } from "@/lib/roles";
import type { Role } from "@/lib/auth";
import type { TranslationKey } from "@/lib/i18n";

type NavItem = {
  href: string;
  labelKey: TranslationKey;
  icon: typeof LayoutDashboard;
  roles?: Role[];
};

const navItems: NavItem[] = [
  { href: "/dashboard", labelKey: "overview", icon: LayoutDashboard },
  { href: "/dashboard/products", labelKey: "products", icon: Package },
  { href: "/dashboard/stores", labelKey: "stores", icon: Building2 },
  { href: "/dashboard/branch-performance", labelKey: "branchPerformance", icon: BarChart3 },
  { href: "/dashboard/inventory", labelKey: "inventory", icon: Boxes },
  { href: "/dashboard/purchases", labelKey: "purchases", icon: ShoppingCart },
  { href: "/dashboard/stock-movements", labelKey: "stockMovements", icon: Shuffle },
  { href: "/dashboard/customers", labelKey: "customers", icon: Users },
  { href: "/dashboard/sales-orders", labelKey: "salesOrders", icon: ReceiptText },
  { href: "/dashboard/cash-shifts", labelKey: "cashShifts", icon: Wallet },
  { href: "/dashboard/expenses", labelKey: "expenses", icon: Receipt },
  { href: "/dashboard/gift-cards", labelKey: "giftCards", icon: Gift },
  { href: "/dashboard/activity", labelKey: "activityHistory", icon: History, roles: ["OWNER"] },
  { href: "/dashboard/settings", labelKey: "settings", icon: Settings, roles: ["OWNER"] },
];

export function DashboardShell({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { auth, logout } = useAuth();
  const { t } = usePreferences();
  const { stores, activeStoreId, setActiveStoreId } = useStoreContext();
  const visibleNavItems = navItems.filter(
    (item) => !item.roles || (auth?.user.role && item.roles.includes(auth.user.role)),
  );

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-background text-foreground">
        <a href="#dashboard-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-30 focus:rounded-md focus:bg-surface focus:p-3 focus:font-semibold focus:text-primary">{t("skipToContent")}</a>
        <aside className="fixed inset-y-0 left-0 hidden w-72 border-r border-ui-border/80 bg-surface/95 shadow-ui-card backdrop-blur lg:flex lg:flex-col">
          <div className="flex min-h-24 items-end gap-3 border-b border-ui-border/80 px-6 pb-5">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-ui-control">
              <BarChart3 size={18} />
            </div>
            <div>
              <div className="text-base font-bold text-foreground">StorePilot</div>
              <div className="mt-0.5 text-xs font-medium text-foreground-secondary">{t("operationsConsole")}</div>
            </div>
          </div>

          {stores.length > 1 ? (
            <div className="border-b border-ui-border/80 px-4 py-3">
              <label className="block text-xs font-semibold text-foreground-secondary">
                {t("activeStore")}
                <select
                  aria-label={t("activeStore")}
                  value={activeStoreId}
                  onChange={(event) => setActiveStoreId(event.target.value)}
                  className="mt-1.5 h-9 w-full rounded-md border border-control-border bg-surface px-2.5 text-xs font-semibold text-foreground shadow-ui-field"
                >
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name} ({store.currency ?? "THB"})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          <nav aria-label={t("dashboardNavigation")} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-5">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`group flex h-11 items-center gap-3 rounded-lg px-3 text-sm transition ${
                    active
                      ? "bg-selected font-bold text-selected-foreground shadow-ui-control"
                      : "font-semibold text-foreground-secondary hover:bg-surface-muted hover:text-foreground"
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
                      active
                        ? "bg-selected-foreground/10 text-selected-foreground"
                        : "bg-surface-muted text-foreground-secondary group-hover:text-foreground"
                    }`}
                  >
                    <Icon size={16} />
                  </span>
                  {t(item.labelKey as TranslationKey)}
                </Link>
              );
            })}
          </nav>

          <div className="border-t border-ui-border/80 p-4">
            <div className="rounded-lg border border-ui-border bg-surface-muted p-3 shadow-ui-control">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-100 text-sm font-bold text-teal-800 dark:bg-teal-950 dark:text-teal-200">
                  {(auth?.user.name ?? "S").slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-foreground">
                    {auth?.user.name ?? "StorePilot user"}
                  </div>
                  <div className="mt-1 truncate text-xs text-foreground-secondary">{auth?.user.email}</div>
                </div>
              </div>
              <div className="mt-3 inline-flex rounded-md bg-success-surface px-2 py-1 text-xs font-semibold text-success">
                {auth?.user.role}
              </div>
              {!canAdminUsers(auth?.user.role) ? (
                <div className="mt-2 text-xs text-foreground-secondary">
                  {auth?.user.role === "STAFF" ? t("readOnly") : t("management")}
                </div>
              ) : null}
            </div>
            <button
              onClick={logout}
              className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-ui-border bg-surface text-sm font-semibold text-foreground-secondary shadow-ui-control transition hover:bg-surface-muted"
            >
              <LogOut size={16} />
              {t("signOut")}
            </button>
          </div>
        </aside>

        <div className="lg:pl-72">
          <header className="sticky top-0 z-10 border-b border-ui-border/80 bg-surface/90 shadow-ui-control backdrop-blur-xl">
            <div className="grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 px-4 py-4 sm:px-5 lg:flex lg:px-8">
              <div className="min-w-0 lg:flex-1">
                <h1 className="text-xl font-bold tracking-normal text-foreground sm:text-2xl">{title}</h1>
                <p className="mt-1 max-w-3xl text-sm leading-6 text-foreground-secondary">{description}</p>
              </div>
              <div className="flex items-center gap-2">
                <CommandPalette />
                <AlertsBell />
                <AppChromeControls />
              </div>
              {action ? (
                <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
                  {action}
                </div>
              ) : null}
            </div>
            <nav aria-label={t("dashboardNavigation")} className="flex gap-2 overflow-x-auto px-4 pb-3 sm:px-5 lg:hidden">
              {visibleNavItems.map((item) => {
                const active = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));
                const Icon = item.icon;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-sm transition ${
                      active
                        ? "bg-selected font-bold text-selected-foreground"
                        : "bg-surface-muted font-semibold text-foreground-secondary hover:bg-selected/30 hover:text-foreground"
                    }`}
                  >
                    <Icon size={15} />
                    {t(item.labelKey as TranslationKey)}
                  </Link>
                );
              })}
              <button type="button" onClick={logout} className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg border border-ui-border bg-surface-muted px-3 text-sm font-semibold text-foreground-secondary">
                <LogOut size={15} aria-hidden="true" /> {t("signOut")}
              </button>
            </nav>
          </header>

          <main id="dashboard-content" tabIndex={-1} className="min-w-0 scroll-mt-44 px-4 py-6 sm:px-5 lg:scroll-mt-24 lg:px-8">
            {auth?.user && auth.user.role !== "OWNER" && auth.user.storeId === null ? (
              <div role="status" className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                <p className="font-bold">{t("unassignedStoreTitle")}</p>
                <p className="mt-1">{t("unassignedStoreDescription")}</p>
              </div>
            ) : null}
            {children}
          </main>
        </div>
      </div>
    </ProtectedRoute>
  );
}
