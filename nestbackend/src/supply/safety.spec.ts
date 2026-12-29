import { compare, safety } from './safety';
import { leadProfile } from './lead';
it('raises buffers as service or lead variation increases, with bounded fallbacks', () => {
  const units = Array.from({ length: 28 }, (_, i) => (i % 2 ? 10 : 2));
  const profile = leadProfile({
    id: 'x',
    name: 'x',
    lead: 2,
    history: [1, 3, 5].map((complete) => ({
      first: 1,
      complete,
      promised: 3,
      partial: false,
      elapsed: 9,
    })),
  });
  const values = ([90, 95, 99] as const).map((l) => safety(units, profile, l));
  expect(values.map((x) => x.buffer)).toEqual([18, 23, 33]);
  expect(values[0]).toMatchObject({
    leadDays: 3,
    leadSd: 2,
    leadSource: 'RECEIPTS',
  });
  expect(safety([], undefined, 95).mode).toBe('NO_HISTORY');
  expect(safety([1, 3], undefined, 95)).toMatchObject({
    mode: 'FIXED',
    buffer: 6,
  });
  expect(safety(Array<number>(30).fill(0), undefined, 95).buffer).toBe(0);
  expect(
    compare([...Array<number>(14).fill(2), ...Array<number>(7).fill(3)], 95),
  ).toEqual({ folds: 1, dynamicShort: 7, fixedShort: 1 });
});
