import { history, type Sale } from './value';
import { report, segment } from './report';
const sale = (age: number): Sale => ({
  age,
  totalAmount: '40',
  taxAmount: '0',
  refund: '0',
  cost: '10',
  reversals: [],
  cancelled: null,
});
it('shares RFM boundaries, applies overrides and tracks changes without reclassifying the whole store on search', () => {
  const visits = history([14, 20, 28].map(sale));
  expect(segment(visits, {})).toBe('CHAMPION');
  expect(segment(visits, { frequency: 4 })).toBe('ACTIVE');
  expect(segment(visits, { idle: 10 })).toBe('AT_RISK');
  const data = report('2026-03-16', { search: 'tea' });
  data.add({ id: 'a', name: 'Tea', sales: [1, 20, 35, 100].map(sale) });
  data.add({ id: 'b', name: 'Milk', sales: [59].map(sale) });
  expect(data.result()).toMatchObject({
    count: 1,
    items: [{ id: 'a', path: ['DORMANT', 'ACTIVE', 'CHAMPION'] }],
    moves: [
      { from: 'ACTIVE', to: 'CHAMPION', count: 1 },
      { from: 'DORMANT', to: 'LAPSED', count: 1 },
    ],
  });
});
