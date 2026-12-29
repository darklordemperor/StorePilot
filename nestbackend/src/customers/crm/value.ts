import { Decimal } from '@prisma/client/runtime/client';
import { withoutTax } from '../../statistics/tax-share';

export interface Sale {
  age: number;
  totalAmount: string;
  taxAmount: string;
  cost: string;
  refund: string;
  cancelled: number | null;
  reversals: { age: number; amount: string; cost: string }[];
}
export interface Visit {
  age: number;
  net: Decimal;
  profit: Decimal;
}

// An age of one denotes yesterday in the store timezone. Snapshots exclude their cutoff day.
export function history(rows: Sale[], cutoff = 0): Visit[] {
  return rows
    .flatMap((row) => {
      if (
        row.age <= cutoff ||
        (row.cancelled !== null && row.cancelled > cutoff)
      )
        return [];
      let net =
          Number(row.refund) === 0
            ? new Decimal(row.totalAmount)
            : new Decimal(row.totalAmount).sub(row.refund),
        cost = new Decimal(row.cost);
      for (const r of row.reversals)
        if (r.age <= cutoff && cutoff > 0) {
          net = net.add(r.amount);
          cost = cost.add(r.cost);
        }
      if (!net.gt(0)) return [];
      return [
        {
          age: row.age - cutoff,
          net,
          profit: (Number(row.taxAmount) === 0
            ? net
            : withoutTax(net, row)
          ).sub(cost),
        },
      ];
    })
    .sort((a, b) => a.age - b.age);
}
export function total(visits: Visit[], key: 'net' | 'profit') {
  return visits.reduce((s, v) => s.add(v[key]), new Decimal(0));
}
function projected(visits: Visit[]) {
  const span = visits.at(-1)?.age ?? 0;
  const activeDays = span - (visits[0]?.age ?? 0);
  const recent = visits.filter((v) => v.age <= 90);
  const base = total(recent, 'profit');
  const forecast =
    activeDays >= 30 && span >= 90
      ? base
          .mul(2)
          .add(
            total(
              visits.filter((v) => v.age > 90 && v.age <= 180),
              'profit',
            ),
          )
          .div(3)
          .toFixed(2)
      : null;
  return { activeDays, forecast, baseline: base.toFixed(2) };
}
export function value(visits: Visit[]) {
  return {
    ...projected(visits),
    revenue: total(visits, 'net').toFixed(2),
    profit: total(visits, 'profit').toFixed(2),
    orders: visits.length,
  };
}
export function valueTest() {
  let samples = 0,
    error = new Decimal(0),
    baseline = new Decimal(0);
  return {
    add(prior: Visit[], current: Visit[]) {
      const model = projected(prior);
      if (model.forecast === null) return;
      const actual = total(
        current.filter((v) => v.age <= 90),
        'profit',
      );
      error = error.add(actual.sub(model.forecast).abs());
      baseline = baseline.add(actual.sub(model.baseline).abs());
      samples++;
      return { actual, forecast: model.forecast };
    },
    result: () => ({
      samples,
      mae: samples ? error.div(samples).toFixed(2) : null,
      baselineMae: samples ? baseline.div(samples).toFixed(2) : null,
    }),
  };
}
