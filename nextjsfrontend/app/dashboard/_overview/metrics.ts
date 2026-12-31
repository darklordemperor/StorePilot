import type { StatisticsResponse } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";

export type MetricBreakdown = {
  label: string;
  value: number;
  unit: string;
  detail: string;
  color: string;
  barClass: string;
};

export const metricColors = ["#2563eb", "#f59e0b", "#8b5cf6", "#14b8a6"];

export function createMetricBreakdown(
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
