import { Decimal } from '@prisma/client/runtime/client';
import { cohorts } from './cohort';
const visit = (age: number) => ({
  age,
  profit: new Decimal(0),
  net: new Decimal('1.05'),
});
it('only counts a buyer once per month, retains expansion revenue and omits unobserved periods', () => {
  const report = cohorts('2026-04-02', 'month');
  expect(report.add([1, 3, 4, 35].map(visit), '2026-02-01', 1)).toBe(true);
  report.add([visit(42)]);
  report.add([visit(4), visit(400)]);
  expect(report.result()[4].cells).toEqual([
    {
      period: '2026-02-01',
      count: 2,
      revenue: '2.10',
      retention: 100,
      revenueRetention: 100,
    },
    {
      period: '2026-03-01',
      count: 1,
      revenue: '2.10',
      retention: 50,
      revenueRetention: 100,
    },
  ]);
  expect(report.result()[5].cells).toHaveLength(1);
  expect(report.result()[5].cells[0].retention).toBeNull();
});
it('uses Monday boundaries with observed zeros', () => {
  const report = cohorts('2026-03-16', 'week');
  report.add([visit(14)]);
  expect(report.result()[4].cells[1]).toMatchObject({
    period: '2026-03-09',
    count: 0,
    retention: 0,
  });
});
