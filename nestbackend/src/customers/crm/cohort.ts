import { Decimal } from '@prisma/client/runtime/client';
import type { Visit } from './value';

const day = 86400000;
export function cohorts(until: string, unit: 'week' | 'month') {
  const cutoff = Date.parse(until);
  const cursor = new Date(cutoff);
  if (unit === 'week')
    cursor.setUTCDate(cursor.getUTCDate() - ((cursor.getUTCDay() + 6) % 7));
  else cursor.setUTCDate(1);
  const starts: number[] = [];
  for (let i = 0; i <= 6; i++) {
    starts.unshift(cursor.getTime());
    if (unit === 'week') cursor.setUTCDate(cursor.getUTCDate() - 7);
    else cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }
  const rows = starts.slice(0, 6).map((start, i) => ({
    start: new Date(start).toISOString().slice(0, 10),
    cells: Array.from({ length: 6 - i }, () => ({
      count: 0,
      revenue: new Decimal(0),
    })),
  }));
  function index(age: number) {
    const timestamp = cutoff - age * day;
    return starts.findIndex(
      (start, i) => timestamp >= start && timestamp < starts[i + 1],
    );
  }
  return {
    add(visits: Visit[], selected?: string, offset = 0) {
      const first = visits.at(-1);
      if (!first) return false;
      const group = index(first.age);
      if (group < 0) return false;
      const row = rows[group],
        seen = new Set<number>();
      for (const v of visits) {
        const col = index(v.age) - group;
        if (col < 0) continue;
        const cell = row.cells[col];
        if (!seen.has(col)) cell.count++;
        seen.add(col);
        cell.revenue = cell.revenue.add(v.net);
      }
      return row.start === selected && seen.has(offset);
    },
    result: () =>
      rows.map((r, rowIndex) => ({
        start: r.start,
        cells: r.cells.map((cell, i) => {
          const base = r.cells[0];
          return {
            count: cell.count,
            revenue: cell.revenue.toFixed(2),
            period: rows[rowIndex + i].start,
            retention: base.count
              ? Number(((100 * cell.count) / base.count).toFixed(1))
              : null,
            revenueRetention: base.revenue.gt(0)
              ? cell.revenue
                  .mul(100)
                  .div(base.revenue)
                  .toDecimalPlaces(1)
                  .toNumber()
              : null,
          };
        }),
      })),
  };
}
