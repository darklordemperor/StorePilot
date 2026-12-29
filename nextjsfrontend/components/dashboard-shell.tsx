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
  Pencil,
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
import {
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { AlertsBell } from "@/components/alerts-bell";
import { AppChromeControls } from "@/components/app-chrome-controls";
import { CommandPalette } from "@/components/command-palette";
import { ProtectedRoute } from "@/components/protected-route";
import { UserAvatar, UserProfilePanel } from "@/components/user-profile-panel";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { canAdminUsers } from "@/lib/roles";
import type { Role } from "@/lib/auth";
import { roleLabels, type TranslationKey } from "@/lib/i18n";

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
  { href: "/dashboard/finance", labelKey: "financeTitle", icon: BarChart3, roles: ["OWNER", "MANAGER"] },
  { href: "/dashboard/executive", labelKey: "biTitle", icon: LayoutDashboard, roles: ["OWNER", "MANAGER"] },
  { href: "/dashboard/supply", labelKey: "scTitle", icon: Boxes, roles: ["OWNER", "MANAGER"] },
  { href: "/dashboard/crm", labelKey: "crmTitle", icon: Users, roles: ["OWNER", "MANAGER"] },
  { href: "/dashboard/expenses", labelKey: "expenses", icon: Receipt },
  { href: "/dashboard/gift-cards", labelKey: "giftCards", icon: Gift },
  { href: "/dashboard/activity", labelKey: "activityHistory", icon: History, roles: ["OWNER"] },
  { href: "/dashboard/settings", labelKey: "settings", icon: Settings },
];

const SIDEBAR_WIDTH_KEY = "storepilot.sidebarWidth";
const DEFAULT_SIDEBAR_WIDTH = 288;
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 420;
const sidebarListeners = new Set<() => void>();

function clampSidebarWidth(value: number): number {
  return Math.round(Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, value)));
}

function readSidebarWidth(): number {
  if (typeof window === "undefined") {
    return DEFAULT_SIDEBAR_WIDTH;
  }
  const raw = Number(window.localStorage.getItem(SIDEBAR_WIDTH_KEY));
  return Number.isFinite(raw) && raw >= MIN_SIDEBAR_WIDTH
    ? clampSidebarWidth(raw)
    : DEFAULT_SIDEBAR_WIDTH;
}

function writeSidebarWidth(width: number) {
  const clamped = clampSidebarWidth(width);
  window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped));
  for (const listener of sidebarListeners) {
    listener();
  }
}

function subscribeSidebarWidth(callback: () => void) {
  sidebarListeners.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key === SIDEBAR_WIDTH_KEY || event.key === null) {
      callback();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    sidebarListeners.delete(callback);
    window.removeEventListener("storage", onStorage);
  };
}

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
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const sidebarDragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const sidebarWidth = useSyncExternalStore(
    subscribeSidebarWidth,
    readSidebarWidth,
    () => DEFAULT_SIDEBAR_WIDTH,
  );

  function handleSidebarResizeStart(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    sidebarDragRef.current = { startX: event.clientX, startWidth: sidebarWidth };
    setResizingSidebar(true);
  }

  function handleSidebarResizeMove(event: PointerEvent<HTMLDivElement>) {
    const origin = sidebarDragRef.current;
    if (!origin) return;
    writeSidebarWidth(origin.startWidth + (event.clientX - origin.startX));
  }

  function handleSidebarResizeEnd(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    sidebarDragRef.current = null;
    setResizingSidebar(false);
  }
  const visibleNavItems = navItems.filter(
    (item) => !item.roles || (auth?.user.role && item.roles.includes(auth.user.role)),
  );

  return (
    <ProtectedRoute>
      <div
        style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
        className="min-h-screen bg-background text-foreground"
      >
        <a href="#dashboard-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-30 focus:rounded-md focus:bg-surface focus:p-3 focus:font-semibold focus:text-primary">{t("skipToContent")}</a>
        <aside className="fixed inset-y-0 left-0 z-20 hidden border-r border-ui-border/80 bg-surface/95 shadow-ui-card backdrop-blur lg:flex lg:w-(--sidebar-width) lg:flex-col">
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
                <UserAvatar user={auth?.user} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-foreground">
                    {auth?.user.name || "StorePilot user"}
                  </div>
                  <div className="mt-1 truncate text-xs text-foreground-secondary">{auth?.user.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setProfileModalOpen(true)}
                  aria-label={t("editProfile")}
                  title={t("editProfile")}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-ui-border bg-surface text-foreground-secondary transition hover:bg-surface-muted hover:text-foreground"
                >
                  <Pencil size={13} aria-hidden="true" />
                </button>
              </div>
              <div className="mt-3 inline-flex rounded-md bg-success-surface px-2 py-1 text-xs font-semibold text-success">
                {auth ? t(roleLabels[auth.user.role]) : null}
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
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("resizeSidebar")}
            aria-valuenow={sidebarWidth}
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            tabIndex={0}
            title={t("resizeSidebar")}
            data-testid="sidebar-resize-handle"
            onPointerDown={handleSidebarResizeStart}
            onPointerMove={handleSidebarResizeMove}
            onPointerUp={handleSidebarResizeEnd}
            onPointerCancel={handleSidebarResizeEnd}
            onDoubleClick={() => writeSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                writeSidebarWidth(sidebarWidth - 16);
              } else if (event.key === "ArrowRight") {
                event.preventDefault();
                writeSidebarWidth(sidebarWidth + 16);
              } else if (event.key === "Home") {
                event.preventDefault();
                writeSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
              }
            }}
            className={`group absolute inset-y-0 -right-1 z-30 w-2 cursor-col-resize select-none touch-none ${
              resizingSidebar ? "bg-primary/40" : "hover:bg-primary/25"
            }`}
          >
            <span
              aria-hidden="true"
              className={`absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 transition ${
                resizingSidebar ? "bg-primary" : "bg-transparent group-hover:bg-primary/70"
              }`}
            />
          </div>
        </aside>

        <div className="lg:pl-(--sidebar-width)">
          <header className="sticky top-0 z-10 border-b border-ui-border/80 bg-surface/90 shadow-ui-control backdrop-blur-xl">
            <div className="flex flex-col gap-3 px-4 py-4 sm:px-5 lg:px-8">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                <div className="min-w-[min(100%,18rem)] flex-1">
                  <h1 className="text-xl font-bold tracking-normal text-foreground sm:text-2xl">{title}</h1>
                  <p className="mt-1 max-w-3xl text-sm leading-6 text-foreground-secondary">{description}</p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  <CommandPalette />
                  <AlertsBell />
                  <AppChromeControls />
                </div>
              </div>
              {action ? (
                <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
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
        {profileModalOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <button
              type="button"
              aria-label={t("close")}
              onClick={() => setProfileModalOpen(false)}
              className="fixed inset-0 bg-black/50"
            />
            <dialog
              open
              aria-modal="true"
              aria-label={t("myProfile")}
              className="relative z-10 m-0 w-full max-w-lg rounded-xl border border-ui-border bg-surface p-5 text-foreground shadow-2xl"
            >
              <div className="mb-4 flex items-center justify-between gap-4 border-b border-ui-border/80 pb-3">
                <h2 className="text-base font-bold text-foreground">{t("myProfile")}</h2>
                <button
                  type="button"
                  onClick={() => setProfileModalOpen(false)}
                  className="rounded-md border border-ui-border px-2.5 py-1 text-xs font-semibold text-foreground-secondary hover:bg-surface-muted"
                >
                  {t("close")}
                </button>
              </div>
              <UserProfilePanel embedded />
            </dialog>
          </div>
        ) : null}
      </div>
    </ProtectedRoute>
  );
}
