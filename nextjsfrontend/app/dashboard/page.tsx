"use client";

import {
  Activity,
  ArrowUpRight,
  BarChart3,
  ChartPie,
  PackageCheck,
  Plus,
  ShoppingCart,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { ExecutivePnlPanel } from "@/components/executive-pnl-panel";
import { Badge, DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { usePreferences } from "@/components/app-preferences-provider";
import { api } from "@/lib/api";
import type {
  Branch,
  InventoryReorderRule,
  InventoryStock,
  Product,
  SalesOrder,
  StatisticsPeriod,
  StatisticsResponse,
  Store,
} from "@/lib/api";
import {
  formatCurrency,
  formatDateTime,
  productStock,
} from "@/lib/dashboard-data";
import type { TranslationKey } from "@/lib/i18n";
import { useApiResource } from "@/lib/use-api-resource";
import chartStyles from "./charts.module.css";
import { inventoryReorderRows } from "./inventory/inventory-reorder-data";

type DashboardPayload = {
  products: Product[];
  stores: Store[];
  branches: Branch[];
  inventory: InventoryStock[];
  reorderRules: InventoryReorderRule[];
  orders: SalesOrder[];
  statistics: StatisticsResponse;
};

type MetricBreakdown = {
  label: string;
  value: number;
  unit: string;
  detail: string;
  color: string;
  barClass: string;
};

const months = [
  ["Jan", 1],
  ["Feb", 2],
  ["Mar", 3],
  ["Apr", 4],
  ["May", 5],
  ["Jun", 6],
  ["Jul", 7],
  ["Aug", 8],
  ["Sep", 9],
  ["Oct", 10],
  ["Nov", 11],
  ["Dec", 12],
] as const;
const years = [2025, 2026];
const metricColors = ["#2563eb", "#f59e0b", "#8b5cf6", "#14b8a6"];

export default function DashboardPage() {
  const { t } = usePreferences();
  const [period, setPeriod] = useState<StatisticsPeriod>("week");
  const [month, setMonth] = useState(6);
  const [year, setYear] = useState(2026);

  const loadDashboard = useCallback(
    async (token: string): Promise<DashboardPayload> => {
      const [products, stores, branches, inventory, reorderRules, orders, statistics] =
        await Promise.all([
          api.products(token),
          api.stores(token),
          api.branches(token),
          api.inventory(token),
          api.inventoryReorderRules(token),
          api.salesOrders(token),
          api.statistics(token, { period, month, year }),
        ]);

      return { products, stores, branches, inventory, reorderRules, orders, statistics };
    },
    [month, period, year],
  );

  const { data, error, isLoading, reload } = useApiResource(
    loadDashboard,
    `dashboard:overview:${period}:${month}:${year}`,
  );

  const orders = data?.orders ?? [];
  const products = data?.products.filter((product) => product.isActive && !product.archivedAt) ?? [];
  const inventory = data?.inventory ?? [];
  const statistics = data?.statistics;
  const recentOrders = orders.slice(0, 5);
  const lowProductIds = new Set(inventoryReorderRows(inventory, data?.reorderRules ?? []).filter((row) => row.isLow).map((row) => row.productId));
  const attentionProducts = products
    .map((product) => ({ product, stock: productStock(product, inventory), isLow: lowProductIds.has(product.id) }))
    .sort((a, b) => Number(b.isLow) - Number(a.isLow) || a.stock - b.stock)
    .slice(0, 5);
  const rangeLabel = statistics
    ? `${statistics.startDate} - ${statistics.endDate}`
    : "";

  const breakdown = useMemo(
    () => (statistics ? createMetricBreakdown(statistics, t) : []),
    [statistics, t],
  );

  const topRevenueDays = useMemo(
    () =>
      statistics
        ? [...statistics.series]
            .sort((a, b) => b.revenue - a.revenue)
            .slice(0, 4)
        : [],
    [statistics],
  );

  const topEfficiencyDays = useMemo(
    () =>
      statistics
        ? [...statistics.series]
            .map((item) => ({
              ...item,
              average: item.revenue / Math.max(item.orderCount, 1),
            }))
            .sort((a, b) => b.average - a.average)
            .slice(0, 4)
        : [],
    [statistics],
  );

  return (
    <DashboardShell
      title={t("dashboardTitle")}
      description={t("dashboardDescription")}
      action={
        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          <PeriodControls
            period={period}
            setPeriod={setPeriod}
            month={month}
            setMonth={setMonth}
            year={year}
            setYear={setYear}
          />
          <PageAction href="/dashboard/sales-orders">
            <Plus size={16} /> {t("newSale")}
          </PageAction>
        </div>
      }
    >
      <ResourceState
        isLoading={isLoading}
        error={error}
        isEmpty={!data || !statistics}
        emptyTitle={t("empty")}
        emptyDescription={t("emptyDescription")}
        forbiddenTitle={t("forbidden")}
        forbiddenDescription={t("forbiddenDescription")}
        errorTitle={t("requestFailed")}
        retryLabel={t("retry")}
        onRetry={reload}
      >
        {statistics ? (
          <>
            <div className="rounded-md border border-ui-border bg-surface p-5 shadow-ui-card">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-foreground">
                    {t("statisticsDetailDashboard")}
                  </h2>
                  <p className="mt-1 text-sm text-foreground-secondary">
                    {rangeLabel}. {t("statisticsDetailDescription")}
                  </p>
                </div>
                <Badge tone="blue">{t("databaseStatistics")}</Badge>
              </div>

              <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <SummaryCard
                  label={t("totalRevenue")}
                  value={formatCurrency(statistics.totals.revenue)}
                  note={t("totalRevenueNote")}
                />
                <SummaryCard
                  label={t("salesOrders")}
                  value={String(statistics.totals.orderCount)}
                  note={`${statistics.totals.customerCount} ${t("customerVisitsRecorded")}`}
                />
                <SummaryCard
                  label={t("unitsSold")}
                  value={String(statistics.totals.unitsSold)}
                  note={t("unitsSoldNote")}
                />
                <SummaryCard
                  label={t("averageOrder")}
                  value={formatCurrency(
                    statistics.totals.revenue /
                      Math.max(statistics.totals.orderCount, 1),
                  )}
                  note={t("averageOrderNote")}
                />
              </div>

              <div className="mt-6">
                <ExecutivePnlPanel />
              </div>

              <div className="mt-6">
                <h3 className="text-sm font-bold text-foreground">
                  {t("metricCategorySummary")}
                </h3>
                <p className="mt-1 text-sm leading-6 text-foreground-secondary">
                  {t("metricCategoryDescription")}
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  {breakdown.map((item) => (
                    <MetricCard key={item.label} item={item} />
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-6 grid gap-6 xl:grid-cols-[1.55fr_0.85fr]">
              <ChartPanel
                icon={<BarChart3 size={16} />}
                title={t("dailyOperationsStack")}
                description={t("dailyOperationsStackDescription")}
                detail={`${t("highestRevenueDayAt")}: ${topRevenueDays[0]?.date ?? "-"} (${formatCurrency(topRevenueDays[0]?.revenue ?? 0)})`}
              >
                <StackedActivityChart
                  statistics={statistics}
                  labels={[
                    t("salesOrders"),
                    t("productBuys"),
                    t("customers"),
                    t("returns"),
                  ]}
                />
              </ChartPanel>

              <ChartPanel
                icon={<ChartPie size={16} />}
                title={t("operationalShare")}
                description={t("operationalShareDescription")}
                detail={`${statistics.totals.productReturnCount} ${t("returns")} / ${statistics.totals.productBuyCount} ${t("productBuys")}`}
              >
                <DonutShareChart
                  breakdown={breakdown.slice(0, 4)}
                  totalLabel={t("totalActivity")}
                />
              </ChartPanel>
            </div>

            <div className="mt-6 grid gap-6 xl:grid-cols-2">
              <RankPanel
                title={t("highestRevenueDays")}
                description={t("highestRevenueDaysDescription")}
                rows={topRevenueDays.map((item) => ({
                  label: item.date,
                  meta: `${item.orderCount} ${t("salesOrders")} · ${item.unitsSold} ${t("unitUnits")}`,
                  value: formatCurrency(item.revenue),
                  percent:
                    item.revenue /
                    Math.max(topRevenueDays[0]?.revenue ?? item.revenue, 1),
                }))}
              />
              <RankPanel
                title={t("bestAverageOrderDays")}
                description={t("bestAverageOrderDaysDescription")}
                rows={topEfficiencyDays.map((item) => ({
                  label: item.date,
                  meta: `${formatCurrency(item.revenue)} ${t("revenue")}`,
                  value: formatCurrency(item.average),
                  percent:
                    item.average /
                    Math.max(topEfficiencyDays[0]?.average ?? item.average, 1),
                }))}
              />
            </div>

            <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_0.8fr]">
              <Section title={t("recentOrders")} aside={<Badge tone="blue">{t("live")}</Badge>}>
                <DataTable
                  columns={[t("order"), t("customer"), t("branch"), t("total"), t("status")]}
                  rows={recentOrders.map((order) => [
                    <span key="number" className="font-semibold text-foreground">
                      {order.orderNumber}
                    </span>,
                    order.customer?.name ?? "-",
                    order.branch?.name ?? "-",
                    formatCurrency(order.totalAmount),
                    <Badge key="status" tone={order.status === "COMPLETED" ? "emerald" : "amber"}>
                      {order.status}
                    </Badge>,
                  ])}
                />
              </Section>

              <Section title={t("operationsFeed")}>
                <div className="space-y-4">
                  {recentOrders.slice(0, 4).map((order, index) => (
                    <div key={order.id} className="flex gap-3">
                      <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-muted text-foreground-secondary">
                        {index === 0 ? (
                          <ShoppingCart size={16} />
                        ) : index === 1 ? (
                          <PackageCheck size={16} />
                        ) : (
                          <Activity size={16} />
                        )}
                      </div>
                      <div>
                        <div className="text-sm font-medium text-foreground">
                          {order.orderNumber} - {formatCurrency(order.totalAmount)}
                        </div>
                        <div className="mt-1 text-xs text-foreground-secondary">
                          {formatDateTime(order.createdAt)}
                        </div>
                      </div>
                    </div>
                  ))}
                  {!recentOrders.length ? (
                    <p className="text-sm text-foreground-secondary">
                      {t("emptyDescription")}
                    </p>
                  ) : null}
                </div>
              </Section>
            </div>

            <div className="mt-6">
              <Section
                title={t("productsAttention")}
                aside={<ArrowUpRight size={16} className="text-foreground-muted" />}
              >
                <DataTable
                  columns={[t("sku"), t("product"), t("category"), t("stock"), t("price"), t("status")]}
                  rows={attentionProducts.map(({ product, stock, isLow }) => [
                    product.sku,
                    <span key="name" className="font-semibold text-foreground">
                      {product.name}
                    </span>,
                    product.category?.name ?? "-",
                    stock,
                    formatCurrency(product.price),
                    <Badge key="status" tone={isLow ? "amber" : "emerald"}>
                      {isLow ? t("reorder") : t("healthy")}
                    </Badge>,
                  ])}
                />
              </Section>
            </div>
          </>
        ) : null}
      </ResourceState>
    </DashboardShell>
  );
}

function PeriodControls({
  period,
  setPeriod,
  month,
  setMonth,
  year,
  setYear,
}: {
  period: StatisticsPeriod;
  setPeriod: (period: StatisticsPeriod) => void;
  month: number;
  setMonth: (month: number) => void;
  year: number;
  setYear: (year: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex h-10 overflow-hidden rounded-md border border-ui-border bg-surface text-sm font-semibold shadow-ui-control">
        {(["week", "month", "year"] as const).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setPeriod(item)}
            className={`cursor-pointer px-4 capitalize transition ${
              period === item
                ? "bg-selected text-selected-foreground"
                : "text-foreground-secondary hover:bg-surface-muted"
            }`}
          >
            {item}
          </button>
        ))}
      </div>
      {period === "month" ? (
        <select
          value={month}
          onChange={(event) => setMonth(Number(event.target.value))}
          className="h-10 min-w-22 cursor-pointer rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-foreground shadow-ui-field transition hover:border-primary/60 hover:bg-surface-muted/60"
        >
          {months.map(([label, value]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      ) : null}
      {period !== "week" ? (
        <select
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
          className="h-10 min-w-24 cursor-pointer rounded-md border border-control-border bg-surface px-3 text-sm font-semibold text-foreground shadow-ui-field transition hover:border-primary/60 hover:bg-surface-muted/60"
        >
          {years.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="min-w-0 rounded-md border border-ui-border bg-surface-muted p-5 shadow-ui-control">
      <div className="text-sm font-medium text-foreground-secondary">
        {label}
      </div>
      <div
        title={value}
        className="mt-2 truncate text-xl font-bold leading-tight tabular-nums text-foreground sm:text-2xl"
      >
        {value}
      </div>
      <p className="mt-2 text-xs leading-5 text-foreground-secondary">
        {note}
      </p>
    </div>
  );
}

function MetricCard({ item }: { item: MetricBreakdown }) {
  return (
    <div className="rounded-md border border-ui-border bg-surface p-4 shadow-ui-control">
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
        <span className="text-sm font-semibold text-foreground">
          {item.label}
        </span>
      </div>
      <dl className="mt-4 space-y-2 text-xs">
        <div className="flex justify-between gap-3">
          <dt className="text-foreground-secondary">Value</dt>
          <dd className="font-semibold text-foreground">
            {item.value.toLocaleString()} {item.unit}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-foreground-secondary">Meaning</dt>
          <dd className="text-right font-semibold text-foreground">
            {item.detail}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function ChartPanel({
  icon,
  title,
  description,
  detail,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  detail: string;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-md border border-ui-border bg-surface shadow-ui-card">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ui-border p-5">
        <div>
          <div className="flex items-center gap-2 text-base font-bold text-foreground">
            <span className="text-foreground-muted">{icon}</span>
            {title}
          </div>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-foreground-secondary">
            {description}
          </p>
          <p className="mt-2 text-xs font-semibold text-foreground-secondary">
            {detail}
          </p>
        </div>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function StackedActivityChart({
  statistics,
  labels,
}: {
  statistics: StatisticsResponse;
  labels: string[];
}) {
  const max = Math.max(
    ...statistics.series.map(
      (item) =>
        item.orderCount +
        item.productBuyCount +
        item.customerCount +
        item.productReturnCount,
    ),
    1,
  );
  const ticks = [
    ...new Set([max, Math.round((max * 2) / 3), Math.round(max / 3), 0]),
  ];

  return (
    <div>
      <div className="mb-4 flex flex-wrap justify-end gap-3 text-xs font-semibold text-foreground-secondary">
        {labels.map((label, index) => (
          <span key={label} className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: metricColors[index] }}
            />
            {label}
          </span>
        ))}
      </div>
      <div className={`${chartStyles.plot} h-80 rounded-lg py-5 pr-4 pl-12 sm:pl-14`}>
        <div className="relative isolate flex h-full items-end gap-0.5 border-b border-l border-ui-border px-1 sm:gap-1 sm:px-2">
          {ticks.map((tick) => (
            <div
              key={tick}
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 -z-10 border-t border-ui-border"
              style={{ bottom: `${(tick / max) * 100}%` }}
            >
              <span className="absolute right-full -translate-y-1/2 pr-2 text-[11px] font-medium tabular-nums text-foreground-muted">
                {tick}
              </span>
            </div>
          ))}
          {statistics.series.map((item) => {
            const segments = [
              item.orderCount,
              item.productBuyCount,
              item.customerCount,
              item.productReturnCount,
            ];
            const total = segments.reduce((sum, value) => sum + value, 0);
            const description = [
              item.date,
              ...segments.map((value, index) => `${labels[index]} ${value.toLocaleString()}`),
            ].join(" · ");

            return (
              <div
                key={item.date}
                className="flex h-full min-w-0 flex-1 items-end justify-center"
                role="img"
                aria-label={description}
                title={description}
              >
                {total > 0 && (
                  <div
                    className={`${chartStyles.bar} flex flex-col overflow-hidden rounded-t-sm`}
                    style={{ height: `${(total / max) * 100}%` }}
                  >
                    {segments.map((value, segmentIndex) => (
                      value > 0 && (
                        <span
                          key={segmentIndex}
                          className={`${chartStyles.segment} flex-none`}
                          style={{
                            height: `${(value / total) * 100}%`,
                            backgroundColor: metricColors[segmentIndex],
                          }}
                        />
                      )
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-3 flex justify-between text-xs text-foreground-secondary">
        <span>{statistics.series[0]?.date}</span>
        <span>{statistics.series[statistics.series.length - 1]?.date}</span>
      </div>
    </div>
  );
}

function DonutShareChart({
  breakdown,
  totalLabel,
}: {
  breakdown: MetricBreakdown[];
  totalLabel: string;
}) {
  const total = breakdown.reduce((sum, item) => sum + item.value, 0);
  const stops: string[] = [];
  let cumulative = 0;
  for (const item of breakdown) {
    if (item.value > 0) {
      const start = (cumulative / total) * 360;
      cumulative += item.value;
      const end = (cumulative / total) * 360;
      stops.push(`${item.color} ${start}deg ${end}deg`);
    }
  }

  return (
    <div className="grid min-h-80 items-center gap-6">
      <div
        className={`${chartStyles.donut} relative isolate mx-auto mb-2 grid aspect-square w-56 max-w-full place-items-center rounded-full`}
        style={{ backgroundImage: stops.length ? `conic-gradient(${stops.join(", ")})` : undefined }}
      >
        <div className={`${chartStyles.donutCenter} relative grid aspect-square w-[56%] place-items-center rounded-full text-center`}>
          <div>
            <div className="text-[11px] font-medium text-foreground-secondary">
              {totalLabel}
            </div>
            <div className="mt-1 text-lg font-bold tabular-nums text-foreground">
              {total.toLocaleString()}
            </div>
          </div>
        </div>
      </div>
      <div className="space-y-3">
        {breakdown.map((item) => {
          const percent = total > 0 ? (item.value / total) * 100 : 0;

          return (
            <div
              key={item.label}
              className="flex items-center justify-between gap-4 border-b border-ui-border pb-2 text-sm last:border-0"
            >
              <span className="flex items-center gap-2 text-foreground-secondary">
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: item.color }}
                />
                {item.label}
              </span>
              <span className="text-right font-semibold text-foreground">
                {percent.toFixed(1)}% · {item.value.toLocaleString()}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RankPanel({
  title,
  description,
  rows,
}: {
  title: string;
  description: string;
  rows: Array<{ label: string; meta: string; value: string; percent: number }>;
}) {
  return (
    <section className="rounded-md border border-ui-border bg-surface p-5 shadow-ui-card">
      <div>
        <h3 className="text-base font-bold text-foreground">
          {title}
        </h3>
        <p className="mt-2 text-sm leading-6 text-foreground-secondary">
          {description}
        </p>
      </div>
      <div className="mt-5 space-y-4">
        {rows.map((row, index) => (
          <div key={`${row.label}-${index}`}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex gap-3">
                <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded bg-surface-muted text-xs font-semibold text-foreground-secondary">
                  {index + 1}
                </span>
                <div>
                  <div className="text-sm font-semibold text-foreground">
                    {row.label}
                  </div>
                  <div className="mt-1 text-xs text-foreground-secondary">
                    {row.meta}
                  </div>
                </div>
              </div>
              <div className="text-sm font-semibold text-foreground">
                {row.value}
              </div>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-gradient-to-r from-rose-500 to-amber-400"
                style={{ width: `${Math.max(8, Math.min(100, row.percent * 100))}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function createMetricBreakdown(
  statistics: StatisticsResponse,
  t: (key: TranslationKey) => string,
): MetricBreakdown[] {
  return [
    {
      label: t("salesOrders"),
      value: statistics.totals.orderCount,
      unit: t("unitOrders"),
      detail: t("salesWorkload"),
      color: metricColors[0],
      barClass: "bg-blue-600",
    },
    {
      label: t("productBuys"),
      value: statistics.totals.productBuyCount,
      unit: t("unitItems"),
      detail: t("buyingDemand"),
      color: metricColors[1],
      barClass: "bg-amber-500",
    },
    {
      label: t("customers"),
      value: statistics.totals.customerCount,
      unit: t("unitVisits"),
      detail: t("trafficSignal"),
      color: metricColors[2],
      barClass: "bg-violet-500",
    },
    {
      label: t("returns"),
      value: statistics.totals.productReturnCount,
      unit: t("unitReturns"),
      detail: t("riskSignal"),
      color: metricColors[3],
      barClass: "bg-teal-500",
    },
    {
      label: t("unitsSold"),
      value: statistics.totals.unitsSold,
      unit: t("unitUnits"),
      detail: t("stockMovementSignal"),
      color: "#0f766e",
      barClass: "bg-teal-700",
    },
  ];
}
