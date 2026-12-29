import { Decimal } from '@prisma/client/runtime/client';
import { zonedCalendarDay, zonedDayStart } from '../common/timezone';

const DAY = 86_400_000;
export const HISTORY = 56;

export function observationWindow(now: Date, timezone: string) {
  const today = zonedCalendarDay(now, timezone).getTime();
  const date = (offset: number) =>
    new Date(today + offset * DAY).toISOString().slice(0, 10);
  const start = date(-HISTORY);
  const until = date(0);
  return {
    start,
    until,
    timezone,
    from: zonedDayStart(start, timezone),
    end: zonedDayStart(until, timezone),
  };
}

export interface DailySales {
  day: string | null;
  net: string;
  invalid: number;
}

export function auditSales(rows: DailySales[], until: string) {
  const invalidOrders = rows.reduce((sum, row) => sum + row.invalid, 0);
  const dates = rows.flatMap((row) => (row.day ? [row.day] : [])).sort();
  const age = (date: string) => (Date.parse(until) - Date.parse(date)) / DAY;
  const historyDays = dates.length ? age(dates[0]) : 0;
  const recentDays = dates.filter((d) => age(d) <= 14).length;
  const issues: string[] = [];
  if (invalidOrders) issues.push('INVALID_ORDERS');
  if (historyDays < 28) issues.push('SHORT_HISTORY');
  if (dates.length < 14) issues.push('SPARSE_HISTORY');
  if (recentDays < 4) issues.push('STALE_HISTORY');
  return {
    ready: issues.length === 0,
    issues,
    historyDays,
    activeDays: dates.length,
    zeroFilledDays: historyDays - dates.length,
    recentDays,
    invalidOrders,
  };
}

export function forecastSales(
  rows: DailySales[],
  window: ReturnType<typeof observationWindow>,
) {
  const audit = auditSales(rows, window.until);
  const totals = Array.from({ length: 7 }, () => new Decimal(0));
  const weeks = Math.floor(audit.historyDays / 7);
  for (const row of rows) {
    if (
      !row.day ||
      Date.parse(window.until) - Date.parse(row.day) > weeks * 7 * DAY
    )
      continue;
    const weekday = new Date(row.day).getUTCDay();
    totals[weekday] = totals[weekday].add(row.net);
  }
  const start = new Date(window.until).getUTCDay();
  const estimate = (days: number) => {
    let sum = new Decimal(0);
    for (let i = 0; i < days; i++) sum = sum.add(totals[(start + i) % 7]);
    return sum.div(weeks).toFixed(2);
  };
  return {
    audit,
    model: 'weekday-mean',
    weeks,
    sales: audit.ready
      ? { days7: estimate(7), days30: estimate(30), days90: estimate(90) }
      : null,
  };
}

export function demand(
  row: { stocked: string; units: number; invalidUnits: number },
  until: string,
  audit: ReturnType<typeof auditSales>,
) {
  const days = Math.max(
    0,
    Math.min(
      audit.historyDays,
      (Date.parse(until) - Date.parse(row.stocked)) / DAY,
    ),
  );
  const valid =
    audit.ready &&
    days >= 14 &&
    !row.invalidUnits &&
    Number.isSafeInteger(row.units) &&
    row.units >= 0;
  const unitsFor = (n: number) => Math.ceil((row.units * n) / days);
  return {
    observedDays: days,
    units: row.units,
    projected: valid
      ? { days7: unitsFor(7), days30: unitsFor(30), days90: unitsFor(90) }
      : null,
  };
}

export function reorder(
  stock: {
    quantity: number;
    incoming: number;
    minimum: number;
    target: number;
  },
  forecast: ReturnType<typeof demand>,
  coverageDays: number,
) {
  if (!forecast.projected) return null;
  const position = stock.quantity + stock.incoming;
  const coverage = Math.ceil(
    (forecast.units * coverageDays) / forecast.observedDays,
  );
  const trigger = Math.max(stock.minimum, coverage);
  const target = Math.max(stock.target, coverage);
  return {
    position,
    coverage,
    trigger,
    target,
    suggested: position <= trigger ? Math.max(0, target - position) : 0,
  };
}

export function aging(
  row: {
    quantity: number;
    cost: string;
    stocked: string;
    lastSale: string | null;
  },
  until: string,
  threshold: number,
) {
  const idleDays = Math.max(
    0,
    (Date.parse(until) -
      Math.max(
        Date.parse(row.stocked),
        Date.parse(row.lastSale ?? row.stocked),
      )) /
      DAY,
  );
  let status = 'ACTIVE';
  if (row.quantity === 0) status = 'EMPTY';
  else if (idleDays >= threshold) status = 'DEAD';
  else if (!row.lastSale) status = 'NEW';
  return {
    status,
    idleDays,
    lastSale: row.lastSale,
    tiedCost:
      status === 'DEAD'
        ? new Decimal(row.cost).mul(row.quantity).toFixed(2)
        : '0.00',
  };
}
