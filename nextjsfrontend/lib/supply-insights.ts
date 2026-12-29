import type { SupplyPlan } from "./api";

export type Line = SupplyPlan["items"][number];
export type Scenario = { horizon: number; change: number; delay: number };

export function demand(
  { sold, observedDays }: Pick<Line["kpi"], "sold" | "observedDays">,
  days: number,
  change = 0,
) {
  if (sold === null || observedDays <= 0) return null;
  return Math.ceil((sold * days * (100 + change)) / (100 * observedDays));
}

// Stress case: pending inbound transfers and POs have no guaranteed arrival.
export function exposure(
  line: Pick<Line, "quantity" | "flow" | "policy" | "kpi">,
  scenario: Scenario,
) {
  const available = line.quantity - (line.flow?.outbound ?? 0);
  const days = line.policy.leadDays + scenario.delay;
  const needed = demand(line.kpi, days, scenario.change);
  return {
    available,
    days,
    gap: needed === null ? null : Math.max(0, needed - available),
  };
}

export function backtest(result: Line["comparison"]) {
  if (!result?.folds) return "scNoSample";
  if (result.dynamicShort === result.fixedShort) return "scTie";
  return result.dynamicShort < result.fixedShort
    ? "scDynamicWins"
    : "scFixedWins";
}

export function priority(
  issue: Line["issue"],
  late: number,
  atRisk: boolean,
  gap: number | null,
) {
  if (issue === "LEDGER_MISMATCH")
    return { rank: 0, label: "scDrift" } as const;
  if (late > 0 || atRisk) return { rank: 1, label: "scRisk" } as const;
  if (issue === "CHECK_SUPPLIER_COST_OR_LIMIT")
    return { rank: 2, label: "scCheck" } as const;
  if (issue === "BUDGET") return { rank: 3, label: "scSkip" } as const;
  return gap && gap > 0 ? ({ rank: 4, label: "scShort" } as const) : null;
}

export function exceptions(lines: Line[], scenario: Scenario) {
  return lines
    .flatMap((line) => {
      const { gap } = exposure(line, scenario);
      const reason = priority(
        line.issue,
        line.flow?.late ?? 0,
        line.atRisk,
        gap,
      );
      return reason
        ? [{ ...reason, sku: line.sku, id: line.productId, gap }]
        : [];
    })
    .sort((a, b) => a.rank - b.rank || (b.gap ?? 0) - (a.gap ?? 0));
}

export function planningRows(
  plan: SupplyPlan,
  scenario: Scenario,
  page: number,
  currency: string,
) {
  const header = [
    "branch_id",
    "source_id",
    "start",
    "until_exclusive",
    "timezone",
    "page",
    "sku",
    "supplier",
    "forecast_days",
    "change_pct",
    "extra_delay_days",
    "baseline_units",
    "scenario_units",
    "lead_gap",
    "primary_flag",
    "issue",
    "purchase_units",
    "transfer_units",
    "currency",
    "line_cost",
  ];
  const rows = plan.items.map((line) => {
    const blocked = line.issue === "BUDGET";
    const { gap } = exposure(line, scenario);
    const flag = priority(line.issue, line.flow?.late ?? 0, line.atRisk, gap);
    const flags = {
      scDrift: "LEDGER",
      scRisk: "DELIVERY",
      scCheck: "TERMS",
      scSkip: "BUDGET",
      scShort: "GAP",
    };
    return [
      plan.branchId,
      plan.sourceBranchId ?? "",
      plan.start,
      plan.until,
      plan.timezone,
      page,
      line.sku,
      line.supplier?.name ?? "",
      scenario.horizon,
      scenario.change,
      scenario.delay,
      demand(line.kpi, scenario.horizon) ?? "",
      demand(line.kpi, scenario.horizon, scenario.change) ?? "",
      gap ?? "",
      flag ? flags[flag.label] : "",
      line.issue ?? "",
      blocked ? 0 : line.purchase.quantity,
      blocked ? 0 : line.transfer.quantity,
      currency,
      blocked ? "0.00" : line.estimatedCost,
    ];
  });
  return [header, ...rows];
}
