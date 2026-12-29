import { anomalies } from './anomalies';
const until = '2026-03-01';
const row = (i: number, net = '100') => ({
  day: new Date(Date.parse(until) - 86400000 * i).toISOString().slice(0, 10),
  invalid: 0,
  net,
});
const prior = [8, 15, 22, 29].map((i) => row(i));
it('compares each day only to its earlier weekdays and flags a missing day', () => {
  expect(
    anomalies([...prior, row(1, '150'), row(2, '999')], until),
  ).toMatchObject([
    { kind: 'SPIKE', samples: 4, baseline: '100.00', changePct: '50.0' },
  ]);
  expect(anomalies([...prior, row(1, '40')], until)).toMatchObject([
    { kind: 'DROP', actual: '40.00', noOrders: false },
  ]);
  expect(anomalies(prior, until)).toMatchObject([
    { kind: 'DROP', noOrders: true },
  ]);
});
it('suppresses sparse, invalid, zero baseline and ordinary changes', () => {
  expect(anomalies(prior.slice(1), until)).toEqual([]);
  expect(anomalies([...prior, { ...row(1), invalid: 1 }], until)).toEqual([]);
  expect(
    anomalies([...prior.map((r) => ({ ...r, net: '0' })), row(1)], until),
  ).toEqual([]);
  expect(anomalies([...prior, row(1, '149.99')], until)).toEqual([]);
});
