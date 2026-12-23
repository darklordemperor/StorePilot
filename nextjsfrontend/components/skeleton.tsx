"use client";

import { usePreferences } from "./app-preferences-provider";

const range = (count: number) => Array.from({ length: count }, (_, index) => index);
const card = "rounded-lg border border-ui-border bg-surface";

/** One grey bar. It stays still for people who prefer reduced motion. */
export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <div className={`rounded-md bg-placeholder motion-safe:animate-pulse ${className}`} />;
}

/** Tells screen readers that something loads, and hides the bars from them. */
export function LoadingState({ children }: { children: React.ReactNode }) {
  const { t } = usePreferences();
  return (
    <div role="status" data-skeleton>
      <span className="sr-only">{t("loading")}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}

/** Same frame as DataTable: rows on wide screens, cards on phones when the table stacks. */
export function TableSkeleton({ columns = 5, rows = 5, stackOnMobile = false }: { columns?: number; rows?: number; stackOnMobile?: boolean }) {
  return (
    <>
      {stackOnMobile ? (
        <div className="space-y-3 md:hidden">
          {range(Math.min(rows, 3)).map((row) => (
            <div key={row} className={`${card} space-y-3 p-4`}>
              {range(Math.min(columns, 4)).map((column) => (
                <div key={column} className="flex justify-between gap-4">
                  <SkeletonBlock className="h-4 w-24" />
                  <SkeletonBlock className="h-4 w-28" />
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : null}
      <div className={`${card} overflow-hidden ${stackOnMobile ? "hidden md:block" : ""}`}>
        {range(rows + 1).map((row) => (
          <div
            key={row}
            className={`grid gap-4 px-4 ${row ? "border-t border-ui-border py-4" : "bg-surface-muted py-3"}`}
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {range(columns).map((column) => (
              <SkeletonBlock key={column} className={row ? `h-4 ${column ? "w-3/4" : "w-full"}` : "h-3 w-1/2"} />
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

export function CardsSkeleton({ count = 4, className = "grid gap-4 sm:grid-cols-2 xl:grid-cols-4" }: { count?: number; className?: string }) {
  return (
    <div className={className}>
      {range(count).map((item) => (
        <div key={item} className={`${card} p-5`}>
          <SkeletonBlock className="h-4 w-24 max-w-full" />
          <SkeletonBlock className="mt-4 h-8 w-32 max-w-full" />
          <SkeletonBlock className="mt-5 h-6 w-20 max-w-full" />
        </div>
      ))}
    </div>
  );
}

const barHeights = ["h-1/3", "h-2/3", "h-1/2", "h-full", "h-3/5", "h-4/5", "h-2/5", "h-3/4"];

export function ChartSkeleton() {
  return (
    <div className={`${card} p-5`}>
      <SkeletonBlock className="h-5 w-48 max-w-full" />
      <SkeletonBlock className="mt-3 h-3 w-64 max-w-full" />
      <div className="mt-6 flex h-52 items-end gap-3 border-b border-ui-border">
        {barHeights.map((height) => (
          <SkeletonBlock key={height} className={`min-w-0 flex-1 rounded-b-none ${height}`} />
        ))}
      </div>
    </div>
  );
}

export function FormSkeleton({ fields = 4, twoColumns = false }: { fields?: number; twoColumns?: boolean }) {
  return (
    <div className="space-y-4">
      <div className={`grid gap-4 ${twoColumns ? "sm:grid-cols-2" : ""}`}>
        {range(fields).map((field) => (
          <div key={field}>
            <SkeletonBlock className="h-4 w-28" />
            <SkeletonBlock className="mt-2 h-10 w-full" />
          </div>
        ))}
      </div>
      <SkeletonBlock className="h-10 w-full" />
    </div>
  );
}

/** Lines with a round mark, such as a feed or a timeline. */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-4">
      {range(rows).map((row) => (
        <div key={row} className="flex gap-3">
          <SkeletonBlock className="h-8 w-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <SkeletonBlock className="h-4 w-3/4" />
            <SkeletonBlock className="mt-2 h-3 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A record with its facts above and its lines below. */
export function DetailsSkeleton({ facts = 4, columns = 4, rows = 3 }: { facts?: number; columns?: number; rows?: number }) {
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <SkeletonBlock className="h-6 w-40" />
        <SkeletonBlock className="h-6 w-20" />
      </div>
      <div className="grid grid-cols-2 gap-4 border-y border-ui-border py-4">
        {range(facts).map((fact) => (
          <div key={fact}>
            <SkeletonBlock className="h-3 w-20" />
            <SkeletonBlock className="mt-2 h-4 w-28 max-w-full" />
          </div>
        ))}
      </div>
      <TableSkeleton columns={columns} rows={rows} stackOnMobile />
    </div>
  );
}

export function ReceiptSkeleton() {
  return (
    <div className={`${card} p-6 shadow-ui-card`}>
      <div className="flex flex-col items-center gap-2 border-b border-ui-border pb-5">
        <SkeletonBlock className="h-6 w-40" />
        <SkeletonBlock className="h-3 w-28" />
        <SkeletonBlock className="h-4 w-36" />
      </div>
      <div className="space-y-4 py-5">
        {range(3).map((line) => (
          <div key={line} className="flex justify-between gap-6">
            <div className="flex-1">
              <SkeletonBlock className="h-4 w-2/3" />
              <SkeletonBlock className="mt-2 h-3 w-1/3" />
            </div>
            <SkeletonBlock className="h-4 w-16" />
          </div>
        ))}
      </div>
      <div className="space-y-3 border-t border-ui-border pt-4">
        {range(3).map((line) => (
          <div key={line} className="flex justify-between">
            <SkeletonBlock className="h-4 w-20" />
            <SkeletonBlock className="h-4 w-20" />
          </div>
        ))}
      </div>
      <SkeletonBlock className="mx-auto mt-6 h-14 w-56 max-w-full" />
    </div>
  );
}

export function StatisticsSkeleton() {
  return (
    <div className="space-y-6">
      <div className={`${card} p-5`}>
        <SkeletonBlock className="h-5 w-56 max-w-full" />
        <SkeletonBlock className="mt-3 h-3 w-80 max-w-full" />
        <CardsSkeleton className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" />
        <CardsSkeleton count={5} className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1.55fr_0.85fr]">
        <ChartSkeleton />
        <ChartSkeleton />
      </div>
    </div>
  );
}
