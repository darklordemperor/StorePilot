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

export function priority(issue: Line["issue"], late: number, atRisk: boolean, gap: number | null) {
  if (issue === "LEDGER_MISMATCH") return { rank: 0, label: "scDrift" } as const;
  if (late > 0 || atRisk) return { rank: 1, label: "scRisk" } as const;
  if (issue === "CHECK_SUPPLIER_COST_OR_LIMIT") return { rank: 2, label: "scCheck" } as const;
  if (issue === "BUDGET") return { rank: 3, label: "scSkip" } as const;
  return gap && gap > 0 ? { rank: 4, label: "scShort" } as const : null;
}

export function exceptions(lines: Line[], scenario: Scenario) {
  return lines.flatMap(line => {
    const { gap } = exposure(line, scenario);
    const reason = priority(line.issue, line.flow?.late ?? 0, line.atRisk, gap);
    return reason ? [{ ...reason, sku: line.sku, id: line.productId, gap }] : [];
  }).sort((a, b) => a.rank - b.rank || (b.gap ?? 0) - (a.gap ?? 0));
}
