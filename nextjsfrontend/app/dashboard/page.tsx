"use client";

import { BarChart3, ChartPie, Plus } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { ExecutivePnlPanel } from "@/components/executive-pnl-panel";
import { Badge, PageAction } from "@/components/dashboard-ui";
import { StatisticsSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { usePreferences } from "@/components/app-preferences-provider";
import { api } from "@/lib/api";
import type { StatisticsPeriod } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { useApiResource } from "@/lib/use-api-resource";
import { ChartPanel, DonutShareChart, StackedActivityChart } from "./_overview/charts";
import { SummaryCard, MetricCard } from "./_overview/cards";
import { PeriodControls } from "./_overview/period-controls";
import { RankPanel } from "./_overview/rank-panel";
import { createMetricBreakdown } from "./_overview/metrics";

import { OperationsFeed } from "./_overview/operations-feed";

export default function DashboardPage() {
  const { t } = usePreferences();
  const [period, setPeriod] = useState<StatisticsPeriod>("week");
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);
  const [year, setYear] = useState(() => new Date().getFullYear());

  const loadStatistics = useCallback((token: string) => api.statistics(token, { period, month, year }), [month, period, year]);
  const { data: statistics, error, isLoading, reload } = useApiResource(loadStatistics);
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

      <OperationsFeed labels={labels} />
    </DashboardShell>
  );
}
