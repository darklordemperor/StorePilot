import { association } from './affinity';
it('uses baskets rather than quantities and suppresses singleton evidence', () => {
  const p = {
    anchor: 'Tea',
    sku: 'Cup',
    baskets: 10,
    base: 4,
    other: 3,
    together: 2,
  };
  expect(association(p)).toMatchObject({
    support: 0.2,
    confidence: 0.5,
    lift: 1.6667,
  });
  expect(association({ ...p, together: 1 })).toBeNull();
  expect(association({ ...p, base: 0 })).toBeNull();
});
