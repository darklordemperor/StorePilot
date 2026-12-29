import { margins } from './profitability';
const product = {
  productId: 'tea',
  sku: 'T',
  categoryId: 'c',
  category: 'Drink',
  net: '1',
  cost: '0.15',
  missing: false,
  expenses: '1',
};
it('conserves cents across pages, categories and branch', () => {
  const rows = [
    product,
    { ...product, productId: 'b' },
    { ...product, productId: 'c', categoryId: null },
  ];
  const report = margins(rows, 0, 3);
  expect(report.products.map((p) => p.expenses)).toEqual([
    '0.33',
    '0.34',
    '0.33',
  ]);
  expect(report.categories.map((c) => c.profit)).toEqual(['1.03', '0.52']);
  expect(report.branch.profit).toBe('1.55');
  expect(margins(rows, 1, 1).products[0]).toEqual(report.products[1]);
});
it('preserves unallocated expenses and marks missing cost at all levels', () => {
  expect(margins([{ ...product, net: '0', cost: '0' }], 0, 1)).toMatchObject({
    branch: { profit: '-1.00' },
    unallocated: '1.00',
  });
  expect(margins([{ ...product, missing: true }], 0, 1)).toMatchObject({
    branch: { profit: null },
    categories: [{ cogs: null }],
    products: [{ missingCost: true }],
  });
});
