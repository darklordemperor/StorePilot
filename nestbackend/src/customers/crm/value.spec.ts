import { history, value, valueTest, type Sale } from './value';
const sale: Sale = {
  age: 150,
  totalAmount: '107',
  taxAmount: '7',
  refund: '53.5',
  cost: '20',
  cancelled: null,
  reversals: [{ age: 5, amount: '53.5', cost: '20' }],
};
it('reverses later refund and cost at the training cutoff and omits future sales', () => {
  const rows = [
    sale,
    { ...sale, age: 20 },
    { ...sale, age: 180, cancelled: 50 },
  ];
  expect(value(history(rows, 90))).toMatchObject({
    profit: '120.00',
    revenue: '214.00',
    orders: 2,
    forecast: '80.00',
  });
  expect(value(history(rows))).toMatchObject({
    orders: 2,
    activeDays: 130,
    profit: '60.00',
    forecast: '30.00',
  });
  const test = valueTest();
  test.add(history(rows, 90), history(rows));
  expect(test.result()).toEqual({
    samples: 1,
    mae: '50.00',
    baselineMae: '90.00',
  });
});
it('does not predict a lifetime from one sale', () => {
  expect(value(history([sale])).forecast).toBeNull();
  expect(valueTest().result().mae).toBeNull();
});
