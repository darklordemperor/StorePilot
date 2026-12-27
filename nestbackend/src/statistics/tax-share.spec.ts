import { withoutTax } from './tax-share';

describe('withoutTax', () => {
  it.each([
    ['tax added to the price', 107, { totalAmount: 107, taxAmount: 7 }, 100],
    ['tax inside the price', 100, { totalAmount: 100, taxAmount: 6.54 }, 93.46],
    ['half of a sale', 53.5, { totalAmount: 107, taxAmount: 7 }, 50],
    ['a sale without tax', 80, { totalAmount: 80, taxAmount: 0 }, 80],
    ['a free sale', 0, { totalAmount: 0, taxAmount: 0 }, 0],
  ])('takes the tax out of %s', (_name, amount, sale, expected) => {
    expect(withoutTax(amount, sale).toDecimalPlaces(2).toNumber()).toBe(
      expected,
    );
  });
});
