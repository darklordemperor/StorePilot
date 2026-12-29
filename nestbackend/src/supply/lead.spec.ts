import { leadProfile } from './lead';
const supplier = { id: 's', name: 'Tea', lead: 9, history: [] };
it('does not infer a promise from current terms and uses the last receipt', () => {
  expect(leadProfile(supplier)).toMatchObject({
    risk: 'UNKNOWN',
    leadDays: 9,
    medianDays: null,
  });
  const history = [2, 4, 6].map((complete) => ({
    complete,
    first: 1,
    promised: 4,
    partial: true,
    elapsed: 10,
  }));
  expect(
    leadProfile({
      ...supplier,
      history: [
        ...history,
        {
          first: null,
          complete: null,
          partial: false,
          promised: 3,
          elapsed: 5,
        },
      ],
    }),
  ).toMatchObject({
    firstDays: 1,
    medianDays: 4,
    p95Days: 6,
    averageDays: 4,
    delayDays: 0.67,
    leadDays: 4,
    partialPct: 75,
    otifPct: 50,
    risk: 'HIGH',
    confidence: 'MEDIUM',
  });
  expect(
    leadProfile({ ...supplier, history: [{ ...history[0], promised: null }] })
      .otifPct,
  ).toBeNull();
});
