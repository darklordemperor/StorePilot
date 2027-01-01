import { Decimal } from '@prisma/client/runtime/client';
import { abc, health, history, type Level, type Period } from './health';
import type { Profile } from './lead';
import type { PlanQuery } from './plan.dto';
import { flowKey, position, route, type Flow } from './route';
import { compare, safety } from './safety';

interface Inputs {
  rows: Level[];
  sources: Map<string, Profile>;
  flows: Map<string, Flow>;
  window: Period;
  query: PlanQuery;
}

export function lot(
  need: number,
  demand: number,
  cost: Decimal,
  orderCost: number,
  rate: number,
  supplier: Profile | undefined,
) {
  const holding = cost.mul(rate).div(100);
  const eoq =
    holding.gt(0) && orderCost > 0
      ? new Decimal(demand)
          .mul(730)
          .mul(orderCost)
          .div(holding)
          .sqrt()
          .ceil()
          .toNumber()
      : 0;
  if (!supplier || need <= 0 || !cost.gt(0)) return { eoq, quantity: 0 };
  const quantity =
    Math.ceil(
      Math.max(need, eoq, supplier.minimumOrderUnits) / supplier.packSize,
    ) * supplier.packSize;
  return { eoq, quantity: quantity <= 2147483647 ? quantity : 0 };
}

function deliveryAtRisk(
  flow: Flow | undefined,
  quantity: number,
  dailyMean: number,
  end: Date,
) {
  if (!flow?.ordered) return false;
  if (flow.late > 0) return true;
  if (!flow.eta) return false;
  const days = Math.max(0, (flow.eta.getTime() - end.getTime()) / 86400000);
  return quantity - (flow.outbound ?? 0) < dailyMean * days;
}

function analyze(row: Level, ctx: Inputs, donor?: Level) {
  const { window: w, query: q, sources, flows } = ctx;
  const {
    annualCarryPct = 20,
    serviceLevel = 95,
    transferDays = 1,
    transferUnitCost = 0,
    orderCost = 0,
  } = q;
  const supplier = sources.get(row.supplierId ?? '');
  const flow = flows.get(flowKey(row.branchId, row.productId));
  const positionUnits = position(row, flow);
  const kpi = health(row, w.days, annualCarryPct);
  const { units, valid } = history(row, w.days);
  const policy = safety(valid ? units : [], supplier, serviceLevel);
  const trigger = Math.max(row.minimum, policy.reorderPoint);
  const target = Math.max(row.target, trigger);
  const shortage =
    valid && positionUnits <= trigger ? Math.max(0, target - positionUnits) : 0;
  const origin = donor ? history(donor, w.days) : null;
  const donorFloor =
    donor && origin?.valid
      ? Math.max(
          donor.minimum,
          donor.target,
          safety(origin.units, supplier, serviceLevel).reorderPoint,
        )
      : 0;
  const reserved = donor
    ? (flows.get(flowKey(donor.branchId, row.productId))?.outbound ?? 0)
    : 0;
  const transfer = route(
    origin?.valid ? donor : undefined,
    reserved,
    donorFloor,
    shortage,
    row.cost,
    policy.leadDays,
    transferDays,
    transferUnitCost,
  );
  const cost = new Decimal(row.cost).toDecimalPlaces(2);
  const remaining = shortage - transfer.quantity;
  const purchase = lot(
    remaining,
    policy.dailyMean,
    cost,
    orderCost,
    annualCarryPct,
    supplier,
  );
  const spend = cost.mul(purchase.quantity).add(transfer.fee);
  const projectedArrival = new Date(
    w.end.getTime() + policy.leadDays * 86400000,
  ).toISOString();
  const atRisk = deliveryAtRisk(flow, row.quantity, policy.dailyMean, w.end);
  return {
    productId: row.productId,
    sku: row.sku,
    quantity: row.quantity,
    unitCost: cost.toFixed(2),
    position: positionUnits,
    supplier,
    flow,
    policy,
    comparison: valid ? compare(units, serviceLevel) : null,
    kpi,
    trigger,
    target,
    shortage,
    transfer,
    purchase,
    projectedArrival,
    atRisk,
    estimatedCost: spend.toFixed(2),
    issue: !valid
      ? 'LEDGER_MISMATCH'
      : remaining > 0 && !purchase.quantity
        ? 'CHECK_SUPPLIER_COST_OR_LIMIT'
        : null,
  };
}

type Analysis = ReturnType<typeof analyze>;
export interface OrderGroup {
  supplierId: string;
  total: string;
  items: { productId: string; quantity: number; unitCost: string }[];
}
function basket(
  lines: (Analysis & { abc: string | null | undefined })[],
  budget?: number,
) {
  const orders = new Map<string, OrderGroup>();
  const transfers: Array<{
    productId: string;
    quantity: number;
    reserveFloor: number;
  }> = [];
  let total = new Decimal(0);
  const items = lines.map((line) => {
    const next = total.add(line.estimatedCost);
    const blocked = budget != null && next.gt(budget);
    const { productId, transfer, purchase, supplier, unitCost } = line;
    if (blocked) return { ...line, issue: 'BUDGET' };
    total = next;
    if (transfer.quantity)
      transfers.push({
        productId,
        quantity: transfer.quantity,
        reserveFloor: transfer.floor,
      });
    if (supplier && purchase.quantity) {
      const order: OrderGroup = orders.get(supplier.id) ?? {
        supplierId: supplier.id,
        total: '0.00',
        items: [],
      };
      order.items.push({ productId, quantity: purchase.quantity, unitCost });
      order.total = new Decimal(unitCost)
        .mul(purchase.quantity)
        .add(order.total)
        .toFixed(2);
      orders.set(supplier.id, order);
    }
    return line;
  });
  return {
    items,
    transfers,
    orders: [...orders.values()],
    total: total.toFixed(2),
  };
}

export function plan(ctx: Inputs) {
  const { rows, query: q, window: w } = ctx;
  const branch = rows.filter((r) => r.branchId === q.branchId);
  const classes = abc(branch);
  const donors = new Map(
    rows
      .filter((r) => r.branchId === q.sourceBranchId)
      .map((r) => [r.productId, r]),
  );
  const candidates = branch
    .filter((r) => !q.productId || r.productId === q.productId)
    .map((r) => ({
      ...analyze(r, ctx, donors.get(r.productId)),
      abc: classes.get(r.productId),
    }))
    .sort(
      (a, b) =>
        Number(b.shortage > 0) - Number(a.shortage > 0) ||
        (a.kpi.daysCover ?? Infinity) - (b.kpi.daysCover ?? Infinity) ||
        a.productId.localeCompare(b.productId),
    );
  const limit = q.limit ?? 50;
  const skip = q.offset ?? ((q.page ?? 1) - 1) * limit;
  return {
    branchId: q.branchId,
    sourceBranchId: q.sourceBranchId,
    start: w.start,
    until: w.until,
    timezone: w.timezone,
    hasNext: candidates.length > skip + limit,
    ...basket(candidates.slice(skip, skip + limit), q.budget),
  };
}
