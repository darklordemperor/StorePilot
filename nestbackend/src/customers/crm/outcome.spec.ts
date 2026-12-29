import { Decimal } from '@prisma/client/runtime/client';
import { compareArms } from './outcome';
const control = {
  members: 100,
  buyers: 10,
  revenue: '1000',
  profit: '200',
  discount: '0',
};
it('scales control per member and charges fixed cost once', () => {
  const result = compareArms(
    { members: 50, buyers: 20, revenue: '800', profit: '160', discount: '20' },
    control,
    new Decimal(10),
  );
  expect(result).toMatchObject({
    revenueLift: '300.00',
    profitLift: '50.00',
    spend: '30.00',
    roi: 166.67,
    delta: 30,
  });
  expect(result?.low).toBeGreaterThan(0);
});
it('does not claim a return without spend or a control group', () => {
  const result = compareArms(control, control, new Decimal(0));
  expect(result?.roi).toBeNull();
  expect(result?.low).toBeLessThan(0);
  expect(result?.high).toBeGreaterThan(0);
  expect(
    compareArms(control, { ...control, members: 0 }, new Decimal(1)),
  ).toBeNull();
});
