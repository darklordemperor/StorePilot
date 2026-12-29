import type { SupplyPlan } from "./api";

export type Line = SupplyPlan["items"][number];
export type Scenario = { horizon: number; change: number; delay: number };

export function demand({ sold, observedDays }: Pick<Line["kpi"], "sold" | "observedDays">, days: number, change = 0) {
  if (sold === null || observedDays <= 0) return null;
  return Math.ceil((sold * days * (100 + change)) / (100 * observedDays));
}

// Stress case: pending inbound transfers and POs have no guaranteed arrival.
export function exposure(line: Pick<Line, "quantity" | "flow" | "policy" | "kpi">, scenario: Scenario) {
  const available = line.quantity - (line.flow?.outbound ?? 0);
  const days = line.policy.leadDays + scenario.delay;
  const needed = demand(line.kpi, days, scenario.change);
  return { available, days, gap: needed === null ? null : Math.max(0, needed - available) };
}

export function backtest(result: Line["comparison"]) {
  if (!result?.folds) return "scNoSample";
  if (result.dynamicShort === result.fixedShort) return "scTie";
  return result.dynamicShort < result.fixedShort ? "scDynamicWins" : "scFixedWins";
}
