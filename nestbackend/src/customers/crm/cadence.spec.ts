import { Decimal } from '@prisma/client/runtime/client';
import { cadenceModel, challenger } from './cadence';
const visits = (...ages: number[]) =>
  ages.map((age) => ({ age, profit: new Decimal(5), net: new Decimal(8) }));
it('withholds sparse estimates, detects overdue and long intervals and scores observed holdouts', () => {
  expect(cadenceModel(visits(2, 3))).toBeNull();
  expect(cadenceModel(visits(2, 42, 82))?.inactive).toBe(true);
  const prior = visits(50, 60, 70, 100);
  expect(cadenceModel(prior, '20')?.profit.toString()).toBe('0');
  const test = challenger();
  expect(test.result().mae).toBeNull();
  test.add([], prior, prior, { actual: new Decimal(0), forecast: '10' });
  test.add(visits(2), prior, prior, { actual: new Decimal(5), forecast: '10' });
  test.add([], visits(1, 8, 15), []);
  expect(test.result()).toEqual({
    mae: '2.50',
    sample: 2,
    precision: 0.5,
    recall: 0.5,
  });
});
