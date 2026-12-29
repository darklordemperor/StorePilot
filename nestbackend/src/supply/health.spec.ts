import { abc, health, period, type Level } from './health';
export const row: Level = {
  productId: 'a',
  branchId: 'b',
  sku: 'A',
  quantity: 10,
  ledger: 10,
  today: 0,
  changes: null,
  sales: null,
  age: 30,
  cost: '5',
  minimum: 10,
  target: 20,
  supplierId: null,
  value: '80',
};
it('reconstructs closes and distinguishes zeros, new stock and ledger drift', () => {
  expect(health(row, 30, 20)).toMatchObject({
    sold: 0,
    turnover: 0,
    dio: null,
    carryingCost: '0.82',
  });
  expect(health({ ...row, ledger: 9 }, 30, 20).sold).toBeNull();
  expect(health({ ...row, age: 0 }, 30, 20).sold).toBeNull();
  expect(
    health({ ...row, age: 2, changes: { 1: 10 }, sales: { 1: 5 } }, 30, 20),
  ).toMatchObject({ turnover: 1, dio: 2, stockoutPct: 50, daysCover: 4 });
  expect(period(new Date('2026-03-31T01:00Z'), 'UTC', 30).start).toBe(
    '2026-03-01',
  );
});
it('classifies before pagination with equal values tied', () => {
  expect([
    ...abc([
      row,
      { ...row, productId: 'b', value: '10' },
      { ...row, productId: 'c', value: '10' },
    ]).values(),
  ]).toEqual(['A', 'B', 'B']);
  expect(health({ ...row, sales: { 2: 8 } }, 30, 20).xyz).toBe('Z');
});
