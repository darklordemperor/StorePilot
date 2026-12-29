import { position, route } from './route';
import type { Level } from './health';
const donor = { quantity: 150 } as Level;
it('protects the source floor, subtracts reservations and compares timing and cost', () => {
  expect(route(donor, 0, 80, 50, '100', 4, 1, 6)).toMatchObject({
    quantity: 50,
    fee: '300.00',
    avoidedPurchase: '5000.00',
  });
  expect(route(donor, 50, 80, 50, '100', 4, 1, 6).quantity).toBe(20);
  expect(route(donor, 0, 80, 50, '100', 4, 5, 6).quantity).toBe(0);
  expect(route(donor, 0, 80, 50, '100', 4, 1, 105).quantity).toBe(0);
  expect(
    position(donor, {
      productId: 'a',
      branchId: 'b',
      inbound: 5,
      outbound: 9,
      ordered: 20,
      late: 10,
      eta: null,
    }),
  ).toBe(166);
});
