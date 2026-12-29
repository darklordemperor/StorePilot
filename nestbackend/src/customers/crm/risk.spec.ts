import { Decimal } from '@prisma/client/runtime/client';
import { risk, riskTest } from './risk';
const visits = (...ages: number[]) =>
  ages.map((age) => ({ age, profit: new Decimal(0), net: new Decimal(1) }));
it('requires distinct shopping dates and compares the shopper with their own median gap', () => {
  expect(risk(visits(1, 1, 2)).score).toBeNull();
  expect(risk(visits(20, 30, 40))).toEqual({
    idle: 20,
    cadence: 10,
    score: 80,
    band: 'HIGH',
  });
  expect(risk(visits(20, 60, 100)).band).toBe('LOW');
  expect(risk(visits(99, 100, 101)).score).toBe(100);
});
it('counts future inactivity separately with undefined ratios on empty history', () => {
  const t = riskTest();
  expect(t.result().precision).toBeNull();
  t.add(visits(20, 30, 40), []);
  t.add(visits(20, 30, 40), visits(30));
  t.add(visits(1, 12, 20), []);
  expect(t.result()).toMatchObject({ precision: 0.5, recall: 0.5, tn: 0 });
});
