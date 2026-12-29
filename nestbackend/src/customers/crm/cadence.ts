import { Decimal } from '@prisma/client/runtime/client';
import { risk } from './risk';
import type { Visit } from './value';

// Keep trial metrics separate from the production ranking.
export function cadenceModel(visits: Visit[], weighted = '0') {
  const { idle, cadence } = risk(visits);
  if (idle === null || cadence === null) return null;
  const inactive = idle > cadence * 1.5 || cadence - idle > 30;
  // Reduce the weighted projection only for buyers past their normal interval.
  const profit = new Decimal(weighted).mul(
    idle > cadence * 1.5 ? 0 : idle > cadence ? 0.5 : 1,
  );
  return { profit: profit.toDecimalPlaces(2), inactive };
}
export function challenger() {
  let error = new Decimal(0),
    sample = 0,
    tp = 0,
    fp = 0,
    fn = 0;
  return {
    add(
      current: Visit[],
      prior30: Visit[],
      prior90: Visit[],
      holdout?: { actual: Decimal; forecast: string },
    ) {
      const predict = holdout && cadenceModel(prior90, holdout.forecast);
      if (holdout && predict) {
        sample++;
        error = error.add(holdout.actual.sub(predict.profit).abs());
      }
      const flag = cadenceModel(prior30)?.inactive;
      if (flag === undefined) return;
      const gone = !current.some((v) => v.age <= 30);
      if (flag && gone) tp++;
      else if (flag) fp++;
      else if (gone) fn++;
    },
    result: () => ({
      sample,
      mae: sample ? error.div(sample).toFixed(2) : null,
      precision: tp + fp ? Number((tp / (tp + fp)).toFixed(4)) : null,
      recall: tp + fn ? Number((tp / (tp + fn)).toFixed(4)) : null,
    }),
  };
}
