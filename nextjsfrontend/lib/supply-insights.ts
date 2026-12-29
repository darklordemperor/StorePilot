import type { SupplyPlan } from "./api";

export type Line = SupplyPlan["items"][number];
export type Scenario = { horizon: number; change: number };

export function demand({ sold, observedDays }: Pick<Line["kpi"], "sold" | "observedDays">, days: number, change = 0) {
  if (sold === null || observedDays <= 0) return null;
  return Math.ceil((sold * days * (100 + change)) / (100 * observedDays));
}
