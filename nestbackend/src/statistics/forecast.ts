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
