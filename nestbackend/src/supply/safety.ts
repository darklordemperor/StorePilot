import { round, stats } from './health';
import type { Profile } from './lead';

const z = { 90: 1.281552, 95: 1.644854, 99: 2.326348 };
export type ServiceLevel = keyof typeof z;
export function safety(
  units: number[],
  supplier: Profile | undefined,
  level: ServiceLevel,
) {
  const leadDays = supplier?.leadDays ?? 7;
  const leadSd = supplier && supplier.samples >= 3 ? supplier.sd : 0;
  const { mean, sd } = stats(units);
  const fixed = Math.ceil(mean * 3);
  const fallback = units.length < 14 || !units.some((x) => x > 0);
  const buffer = fallback
    ? fixed
    : Math.ceil(
        z[level] * Math.sqrt(leadDays * sd ** 2 + mean ** 2 * leadSd ** 2),
      );
  const reorderPoint = Math.ceil(mean * leadDays) + buffer;
  return {
    level,
    z: z[level],
    days: units.length,
    leadDays,
    leadSd,
    dailyMean: round(mean),
    dailySd: round(sd),
    fixed,
    buffer,
    reorderPoint,
    mode: !units.length ? 'NO_HISTORY' : fallback ? 'FIXED' : 'DYNAMIC',
    leadSource: !supplier
      ? 'DEFAULT'
      : supplier.samples >= 3
        ? 'RECEIPTS'
        : 'SUPPLIER',
  };
}

// Compare both policies on the same unseen demand, using fixed lead time only.
export function compare(units: number[], level: ServiceLevel) {
  const errors = { folds: 0, dynamicShort: 0, fixedShort: 0 };
  for (let i = 14; i + 7 <= units.length; i += 7) {
    const s = safety(units.slice(0, i), undefined, level);
    const actual = units.slice(i, i + 7).reduce((a, b) => a + b, 0);
    errors.folds++;
    errors.dynamicShort += Math.max(0, actual - s.reorderPoint);
    errors.fixedShort += Math.max(
      0,
      actual - (s.reorderPoint - s.buffer + s.fixed),
    );
  }
  return errors;
}
