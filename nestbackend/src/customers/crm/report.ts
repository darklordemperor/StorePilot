import { Decimal } from '@prisma/client/runtime/client';
import { challenger } from './cadence';
import { HISTORY } from '../../statistics/forecast';
import { rfmDefaults } from '../../statistics/segments';
import { cohorts } from './cohort';
import {
  history,
  total,
  value,
  valueTest,
  type Sale,
  type Visit,
} from './value';
import { risk, riskTest } from './risk';

export interface Rules {
  idle?: number;
  dormant?: number;
  frequency?: number;
  monetary?: number;
}
export interface Options extends Rules {
  unit?: 'week' | 'month';
  cohort?: string;
  column?: number;
  search?: string;
  limit?: number;
  offset?: number;
  page?: number;
}
export interface Buyer {
  id: string;
  name: string;
  sales: Sale[];
}
export function segment(visits: Visit[], rules: Rules) {
  const recent = visits.filter((v) => v.age <= HISTORY);
  if (!recent.length) return visits.length ? 'LAPSED' : 'NONE';
  const age = recent[0].age;
  if (age > (rules.dormant ?? rfmDefaults.dormant)) return 'DORMANT';
  if (age > (rules.idle ?? rfmDefaults.idle)) return 'AT_RISK';
  return recent.length >= (rules.frequency ?? rfmDefaults.frequency) &&
    total(recent, 'net').gte(rules.monetary ?? rfmDefaults.monetary)
    ? 'CHAMPION'
    : 'ACTIVE';
}
function describe(
  buyer: Buyer,
  q: Options,
  now: Visit[],
  prior: Visit[],
  past: Visit[],
) {
  return {
    id: buyer.id,
    name: buyer.name,
    ...value(now),
    risk: risk(now),
    path: [segment(past, q), segment(prior, q), segment(now, q)],
  };
}
export function report(until: string, q: Options) {
  const grid = cohorts(until, q.unit ?? 'month'),
    money = valueTest(),
    churn = riskTest(),
    alternative = challenger();
  const moves = new Map<string, { from: string; to: string; count: number }>();
  const ranking: { row: ReturnType<typeof describe>; sortKey: Decimal }[] = [];
  const limit = q.limit ?? 20,
    offset = q.offset ?? ((q.page ?? 1) - 1) * limit;
  return {
    add(buyer: Buyer) {
      const now = history(buyer.sales);
      // Simple sales retain the same money and ordering across all historical cutoffs.
      const adjusted = buyer.sales.some(
        (s) => s.cancelled !== null || s.reversals.length > 0,
      );
      const at = (days: number) =>
        adjusted
          ? history(buyer.sales, days)
          : now
              .filter((v) => v.age > days)
              .map((v) => ({ ...v, age: v.age - days }));
      const prior = at(30);
      const inCell = grid.add(now, q.cohort, q.column);
      const training = at(90);
      const holdout = money.add(training, now);
      alternative.add(now, prior, training, holdout);
      churn.add(prior, now);
      const row = describe(buyer, q, now, prior, at(60));
      const [, from, to] = row.path,
        key = from + '/' + to;
      if (from !== 'NONE' || to !== 'NONE') {
        const movement = moves.get(key) ?? { from, to, count: 0 };
        movement.count++;
        moves.set(key, movement);
      }
      if (q.cohort && !inCell) return;
      if (
        q.search &&
        !buyer.name.toLowerCase().includes(q.search.trim().toLowerCase())
      )
        return;
      ranking.push({ row, sortKey: new Decimal(row.forecast ?? 0) });
    },
    result() {
      ranking.sort(
        (a, b) =>
          Number(b.row.forecast !== null) - Number(a.row.forecast !== null) ||
          b.sortKey.cmp(a.sortKey) ||
          a.row.id.localeCompare(b.row.id),
      );
      return {
        until,
        cohorts: grid.result(),
        moves: [...moves.values()],
        valueTest: money.result(),
        riskTest: churn.result(),
        alternative: alternative.result(),
        count: ranking.length,
        items: ranking.slice(offset, offset + limit).map((entry) => entry.row),
      };
    },
  };
}
