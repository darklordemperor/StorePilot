"use client";

import { Activity, ArrowUpRight, BarChart3, ChartPie, PackageCheck, Plus, ShoppingCart } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { ExecutivePnlPanel } from "@/components/executive-pnl-panel";
import { Badge, DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { ListSkeleton, StatisticsSkeleton, TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { usePreferences } from "@/components/app-preferences-provider";
import { api } from "@/lib/api";
import type { StatisticsPeriod } from "@/lib/api";
import { formatCurrency, formatDateTime } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";

import { ChartPanel, DonutShareChart, StackedActivityChart } from "./_overview/charts";
import { SummaryCard, MetricCard } from "./_overview/cards";
import { PeriodControls } from "./_overview/period-controls";
import { RankPanel } from "./_overview/rank-panel";
import { createMetricBreakdown } from "./_overview/metrics";

const loadRecentOrders = (token: string) => api.salesOrders(token, { limit: 5 });
const loadAttention = async (token: string) => (await api.stockLevels(token, { view: "attention", limit: 5 })).items;

export default function DashboardPage() {
  const { t } = usePreferences();
  const [period, setPeriod] = useState<StatisticsPeriod>("week");
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);
  const [year, setYear] = useState(() => new Date().getFullYear());

  const loadStatistics = useCallback((token: string) => api.statistics(token, { period, month, year }), [month, period, year]);
  const { data: statistics, error, isLoading, reload } = useApiResource(loadStatistics);
  const orders = useApiResource(loadRecentOrders);
  const attention = useApiResource(loadAttention);
  const recentOrders = orders.data ?? [];
  const labels = {
    emptyTitle: t("empty"),
    emptyDescription: t("emptyDescription"),
    forbiddenTitle: t("forbidden"),
    forbiddenDescription: t("forbiddenDescription"),
    errorTitle: t("requestFailed"),
    retryLabel: t("retry"),
  };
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
      <ResourceState skeleton={<StatisticsSkeleton />} {...labels} isLoading={isLoading} error={error} isEmpty={!statistics} onRetry={reload}>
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

          </>
        ) : null}
      </ResourceState>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_0.8fr]">
        <Section title={t("recentOrders")} aside={<Badge tone="blue">{t("live")}</Badge>}>
          <ResourceState skeleton={<TableSkeleton columns={5} />} {...labels} isLoading={orders.isLoading} error={orders.error} isEmpty={!recentOrders.length} onRetry={orders.reload}>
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
          </ResourceState>
        </Section>

        <Section title={t("operationsFeed")}>
          <ResourceState skeleton={<ListSkeleton />} {...labels} isLoading={orders.isLoading} error={orders.error} isEmpty={!recentOrders.length} onRetry={orders.reload}>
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
            </div>
          </ResourceState>
        </Section>
      </div>

      <div className="mt-6">
        <Section
          title={t("productsAttention")}
          aside={<ArrowUpRight size={16} className="text-foreground-muted" />}
        >
          <ResourceState skeleton={<TableSkeleton columns={6} />} {...labels} isLoading={attention.isLoading} error={attention.error} isEmpty={!attention.data?.length} onRetry={attention.reload}>
            <DataTable
              columns={[t("sku"), t("product"), t("branch"), t("stock"), t("price"), t("status")]}
              rows={(attention.data ?? []).map((row) => [
                row.sku,
                <span key="name" className="font-semibold text-foreground">
                  {row.product}
                </span>,
                row.branch,
                row.quantity,
                formatCurrency(row.price),
                <Badge key="status" tone={row.isLow ? "amber" : "emerald"}>
                  {row.isLow ? t("reorder") : t("healthy")}
                </Badge>,
              ])}
            />
          </ResourceState>
        </Section>
      </div>
    </DashboardShell>
  );
}
