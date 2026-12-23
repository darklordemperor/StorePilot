"use client";

import { BarChart3 } from "lucide-react";
import { usePathname } from "next/navigation";
import { AppChromeControls } from "./app-chrome-controls";
import { CardsSkeleton, ChartSkeleton, FormSkeleton, ListSkeleton, LoadingState, ReceiptSkeleton, SkeletonBlock, StatisticsSkeleton, TableSkeleton } from "./skeleton";

const threeCards = <CardsSkeleton count={3} className="grid gap-4 md:grid-cols-3" />;
const tableAndForm = (
  <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
    <TableSkeleton columns={6} stackOnMobile />
    <FormSkeleton fields={5} />
  </div>
);
const layouts: Record<string, React.ReactNode> = {
  "/dashboard": <StatisticsSkeleton />,
  "/dashboard/settings": (
    <div className="grid gap-6 xl:grid-cols-2">
      <FormSkeleton fields={5} />
      <FormSkeleton fields={5} />
    </div>
  ),
  "/dashboard/branch-performance": (
    <div className="space-y-6">
      <ChartSkeleton />
      <TableSkeleton columns={6} stackOnMobile />
    </div>
  ),
  "/dashboard/activity": <ListSkeleton rows={8} />,
  "/dashboard/purchases": <TableSkeleton columns={6} stackOnMobile />,
  "/dashboard/inventory/counts": <TableSkeleton columns={6} stackOnMobile />,
  "/dashboard/products": tableAndForm,
  "/dashboard/stock-movements": tableAndForm,
  "/dashboard/gift-cards": tableAndForm,
  "/dashboard/cash-shifts": tableAndForm,
};

/** Stands in for a dashboard page until its code and the session are ready. */
export function DashboardSkeleton() {
  const pathname = usePathname();
  if (/\/(print|receipt)$/.test(pathname)) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
        <LoadingState><ReceiptSkeleton /></LoadingState>
      </main>
    );
  }
  return (
    <div className="min-h-screen bg-background text-foreground">
      <aside className="fixed inset-y-0 left-0 hidden w-72 border-r border-ui-border bg-surface shadow-ui-card lg:flex lg:flex-col">
        <div className="flex min-h-24 items-end gap-3 border-b border-ui-border px-6 pb-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <BarChart3 size={18} />
          </div>
          <div>
            <div className="text-base font-bold">StorePilot</div>
            <SkeletonBlock className="mt-2 h-3 w-32" />
          </div>
        </div>

        <nav className="flex-1 space-y-2 px-3 py-5">
          {[0, 1, 2, 3, 4, 5, 6].map((item) => (
            <SkeletonBlock key={item} className="h-10 w-full" />
          ))}
        </nav>

        <div className="border-t border-ui-border p-4">
          <div className="rounded-md bg-surface-muted p-3">
            <SkeletonBlock className="h-4 w-32" />
            <SkeletonBlock className="mt-3 h-3 w-44" />
            <SkeletonBlock className="mt-4 h-6 w-20" />
          </div>
          <SkeletonBlock className="mt-3 h-10 w-full" />
        </div>
      </aside>

      <div className="lg:pl-72">
        <header className="sticky top-0 z-10 border-b border-ui-border bg-surface/90 shadow-ui-control backdrop-blur">
          <div className="flex min-h-16 items-center justify-between gap-4 px-5 py-4 lg:px-8">
            <div className="min-w-0">
              <SkeletonBlock className="h-7 w-56" />
              <SkeletonBlock className="mt-2 h-4 w-80 max-w-full" />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <SkeletonBlock className="h-10 w-24" />
              <AppChromeControls />
            </div>
          </div>
          <div className="flex gap-2 overflow-x-auto px-5 pb-3 lg:hidden">
            {[0, 1, 2, 3].map((item) => (
              <SkeletonBlock key={item} className="h-9 w-24 shrink-0" />
            ))}
          </div>
        </header>

        <main className="px-5 py-6 lg:px-8">
          <LoadingState>
            {layouts[pathname] ?? <div className="space-y-6">{threeCards}{tableAndForm}</div>}
          </LoadingState>
        </main>
      </div>
    </div>
  );
}
