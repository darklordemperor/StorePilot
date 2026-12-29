import { Decimal } from '@prisma/client/runtime/client';
import {
  auditSales,
  forecastSales,
  observationWindow,
  HISTORY,
  type DailySales,
} from './forecast';

export const horizons = [7, 30, 90] as const;
type Horizon = (typeof horizons)[number];
const DAY = 86400000;

export function predictions(
  history: DailySales[],
  until: string,
  horizon: Horizon,
) {
  const window = observationWindow(new Date(until), 'UTC');
  const past = history.filter(
    (r) => r.day && r.day >= window.start && r.day < until,
  );
  const { sales } = forecastSales(past, window);
  if (!sales) return null;
  const sum = past.reduce((s, r) => s.add(r.net), new Decimal(0));
  return {
    weekday: sales[`days${horizon}`],
    mean: sum.mul(horizon).div(auditSales(past, until).historyDays).toFixed(2),
  };
}

export function metrics(errors: Decimal[], actual: Decimal) {
  const abs = errors.reduce((s, e) => s.add(e.abs()), new Decimal(0));
  const signed = errors.reduce((s, e) => s.add(e), new Decimal(0));
  return {
    wape: actual.isZero() ? null : abs.mul(100).div(actual).toFixed(2),
    mae: errors.length ? abs.div(errors.length).toFixed(2) : null,
    bias: errors.length ? signed.div(errors.length).toFixed(2) : null,
  };
}

// Input contains one immutable, closed-day snapshot per date, including explicit zero days.
export function backtest(series: DailySales[], horizon: Horizon) {
  const weekday: Decimal[] = [],
    mean: Decimal[] = [];
  let total = new Decimal(0),
    skipped = 0;
  for (let i = 0; i < series.length; i++) {
    const r = series[i];
    if (
      !r.day ||
      !/^\d{4}-\d\d-\d\d$/.test(r.day) ||
      new Date(r.day).toISOString().slice(0, 10) !== r.day ||
      r.invalid ||
      !new Decimal(r.net).isFinite() ||
      new Decimal(r.net).isNegative()
    )
      throw new Error('Invalid observation');
    if (i && Date.parse(r.day) - Date.parse(series[i - 1].day ?? '') !== DAY)
      throw new Error('Expected consecutive dates');
  }
  for (let i = HISTORY; i + horizon <= series.length; i++) {
    const projected = predictions(
      series.slice(i - HISTORY, i),
      series[i].day ?? '',
      horizon,
    );
    if (!projected) {
      skipped++;
      continue;
    }
    const actual = series
      .slice(i, i + horizon)
      .reduce((s, r) => s.add(r.net), new Decimal(0));
    total = total.add(actual);
    weekday.push(new Decimal(projected.weekday).sub(actual));
    mean.push(new Decimal(projected.mean).sub(actual));
  }
  return {
    horizon,
    folds: weekday.length,
    skipped,
    weekday: metrics(weekday, total),
    mean: metrics(mean, total),
  };
}
