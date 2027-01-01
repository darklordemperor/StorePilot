import { Decimal } from '@prisma/client/runtime/client';
import { zonedCalendarDay, zonedDayStart } from '../common/timezone';

const DAY = 86400000;
export function period(now: Date, timezone: string, days: number) {
  const end = zonedCalendarDay(now, timezone);
  const until = end.toISOString().slice(0, 10);
  const start = new Date(end.getTime() - days * DAY).toISOString().slice(0, 10);
  return {
    start,
    until,
    timezone,
    days,
    from: zonedDayStart(start, timezone),
    end: zonedDayStart(until, timezone),
  };
}
export type Period = ReturnType<typeof period>;
export interface Level {
  branchId: string;
  productId: string;
  sku: string;
  quantity: number;
  minimum: number;
  target: number;
  supplierId: string | null;
  cost: string;
  age: number;
  ledger: number;
  today: number;
  changes: Record<string, number> | null;
  sales: Record<string, number> | null;
  value: string;
}
export function stats(values: number[]) {
  const n = values.length;
  const mean = n ? values.reduce((a, b) => a + b, 0) / n : 0;
  const sd =
    n > 1
      ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1))
      : 0;
  return { mean, sd };
}
export const round = (n: number) => Number(n.toFixed(2));

export function history(row: Level, days: number) {
  const units: number[] = [],
    closing: number[] = [];
  let balance = row.quantity - row.today;
  for (let ago = 1; ago <= Math.min(days, row.age); ago++) {
    closing.push(balance);
    units.push(row.sales?.[ago] ?? 0);
    balance -= row.changes?.[ago] ?? 0;
  }
  return {
    units: units.reverse(),
    closing,
    valid:
      row.ledger === row.quantity &&
      balance >= 0 &&
      closing.every((n) => n >= 0),
  };
}
function demandClass(available: boolean, days: number, cv: number | null) {
  if (!available || days < 14 || cv === null) return null;
  if (cv <= 0.5) return 'X';
  return cv <= 1 ? 'Y' : 'Z';
}

export function health(row: Level, days: number, annualRate: number) {
  const { units, closing, valid } = history(row, days);
  const demand = stats(units);
  const available = valid && units.length > 0;
  const avg = stats(closing).mean;
  const sold = units.reduce((a, b) => a + b, 0);
  const cv = demand.mean ? demand.sd / demand.mean : null;
  const carrying = new Decimal(row.cost)
    .mul(closing.reduce((a, b) => a + b, 0))
    .mul(annualRate)
    .div(36500);
  return {
    observedDays: units.length,
    ledgerBalance: row.ledger,
    ledgerMatches: valid,
    demand: available ? round(demand.mean) : null,
    sold: available ? sold : null,
    turnover: available && avg > 0 ? round(sold / avg) : null,
    dio: available && sold ? round((avg * units.length) / sold) : null,
    daysCover:
      available && demand.mean ? round(row.quantity / demand.mean) : null,
    stockoutPct: available
      ? round((100 * closing.filter((x) => !x).length) / closing.length)
      : null,
    overstock: available
      ? Math.max(
          0,
          row.quantity - Math.max(row.target, Math.ceil(demand.mean * 30)),
        )
      : null,
    carryingCost:
      available && new Decimal(row.cost).gt(0) ? carrying.toFixed(2) : null,
    xyz: demandClass(available, units.length, cv),
  };
}

// Equal sales values receive the same class, independent of SKU or page.
export function abc(rows: Level[]) {
  const ranked = [...rows].sort((a, b) => new Decimal(b.value).cmp(a.value));
  const total = ranked.reduce((s, r) => s.add(r.value), new Decimal(0));
  const classes = new Map<string, string | null>();
  let running = new Decimal(0),
    prior = new Decimal(0),
    previous = '';
  for (const row of ranked) {
    if (!previous || !new Decimal(row.value).eq(previous)) prior = running;
    const label = prior.lt(total.mul('0.8'))
      ? 'A'
      : prior.lt(total.mul('0.95'))
        ? 'B'
        : 'C';
    classes.set(row.productId, new Decimal(row.value).gt(0) ? label : null);
    previous = row.value;
    running = running.add(row.value);
  }
  return classes;
}
