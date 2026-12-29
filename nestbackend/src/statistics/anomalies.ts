import { Decimal } from '@prisma/client/runtime/client';
import type { DailySales } from './forecast';

export function anomalies(rows: DailySales[], until: string) {
  const values = new Map(rows.map((r) => [r.day, r]));
  const date = (ago: number) =>
    new Date(Date.parse(until) - ago * 86400000).toISOString().slice(0, 10);
  const alerts: Array<{
    day: string;
    kind: 'SPIKE' | 'DROP';
    actual: string;
    baseline: string;
    changePct: string;
    samples: number;
    noOrders: boolean;
  }> = [];
  for (let i = 1; i <= 7; i++) {
    const day = date(i);
    const current = values.get(day);
    if (current?.invalid) continue;
    const history: Decimal[] = [];
    for (let k = 1; k <= 7; k++) {
      const row = values.get(date(i + 7 * k));
      if (row && !row.invalid) history.push(new Decimal(row.net));
    }
    if (history.length < 4) continue;
    const mean = history
      .reduce((s, n) => s.add(n), new Decimal(0))
      .div(history.length);
    const actual = new Decimal(current?.net ?? 0);
    const delta = actual.sub(mean);
    if (mean.lte(0) || delta.abs().lt(mean.mul('0.5'))) continue;
    alerts.push({
      day,
      kind: delta.gt(0) ? 'SPIKE' : 'DROP',
      actual: actual.toFixed(2),
      baseline: mean.toFixed(2),
      changePct: delta.mul(100).div(mean).toFixed(1),
      samples: history.length,
      noOrders: !current,
    });
  }
  return alerts;
}
