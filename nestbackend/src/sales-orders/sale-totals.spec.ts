import { Decimal } from '@prisma/client/runtime/client';
import type { Prisma } from '../generated/prisma/client';
import {
  calculateSaleTotals,
  maxPointsFor,
  repriceDraft,
  type PricedDraft,
} from './sale-totals';

jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('calculateSaleTotals', () => {
  const sale = {
    subtotal: 107,
    manualDiscount: 0,
    promoDiscount: 0,
    pointsRedeemed: 0,
    pointValue: 1,
    taxRate: 7,
  };

  it('adds the tax to prices without tax', () => {
    expect(calculateSaleTotals({ ...sale, taxInclusive: false })).toEqual({
      subtotal: 107,
      discountAmount: 0,
      taxAmount: 7.49,
      totalAmount: 114.49,
    });
  });

  it('takes the tax out of prices that contain it', () => {
    expect(calculateSaleTotals({ ...sale, taxInclusive: true })).toEqual({
      subtotal: 107,
      discountAmount: 0,
      taxAmount: 7,
      totalAmount: 107,
    });
    expect(
      calculateSaleTotals({ ...sale, manualDiscount: 7, taxInclusive: true }),
    ).toMatchObject({ taxAmount: 6.54, totalAmount: 100 });
  });
});

describe('repriceDraft', () => {
  const draft = (extra: Partial<PricedDraft> = {}): PricedDraft => ({
    id: 'o-1',
    orderNumber: 'SO-1',
    paymentMethod: 'CASH',
    promoCodeId: null,
    pointsRedeemed: 0,
    pointValue: new Decimal(1),
    manualDiscount: new Decimal(0),
    discountAmount: new Decimal(0),
    taxRate: new Decimal(0),
    taxInclusive: false,
    ...extra,
  });
  const pointEntries = {
    findFirstOrThrow: jest.fn().mockResolvedValue({ customerId: 'payer' }),
    create: jest.fn(),
  };
  const reprice = (order: PricedDraft, subtotal: number, promo?: object) =>
    repriceDraft(
      {
        promoCode: { findUnique: () => Promise.resolve(promo ?? null) },
        salesOrderPayment: { findMany: () => Promise.resolve([]) },
        customerPointEntry: pointEntries,
      } as unknown as Prisma.TransactionClient,
      order,
      new Decimal(subtotal),
    );

  it('keeps the manual discount, points and tax rate', async () => {
    const order = draft({
      manualDiscount: new Decimal(10),
      pointsRedeemed: 5,
      discountAmount: new Decimal(15),
      taxRate: new Decimal(7),
    });
    await expect(reprice(order, 200)).resolves.toEqual({
      subtotal: 200,
      discountAmount: 15,
      taxAmount: 12.95,
      totalAmount: 197.95,
      pointsRedeemed: 5,
    });
    expect(pointEntries.create).not.toHaveBeenCalled();
    // A discount never makes the total negative.
    await expect(reprice(order, 8)).resolves.toMatchObject({
      discountAmount: 8,
      taxAmount: 0,
      totalAmount: 0,
    });
  });

  it('gives back points that a smaller draft no longer needs', async () => {
    const order = draft({ pointsRedeemed: 5, discountAmount: new Decimal(5) });
    await expect(reprice(order, 3.5)).resolves.toMatchObject({
      pointsRedeemed: 3,
      discountAmount: 3,
      totalAmount: 0.5,
    });
    expect(pointEntries.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        customerId: 'payer',
        salesOrderId: 'o-1',
        type: 'REDEEM',
        points: 2,
      }) as unknown,
    });
    expect(maxPointsFor(10.3, 0.1, 0.2, 1)).toBe(10);
    expect(maxPointsFor(5, 3, 4, 1)).toBe(0);
    expect(maxPointsFor(1.1, 0.2, 0, 0.1)).toBe(9);
  });

  it('keeps the point value that the draft was made with', async () => {
    const order = draft({
      pointsRedeemed: 10,
      pointValue: new Decimal(0.25),
      discountAmount: new Decimal(2.5),
    });
    await expect(reprice(order, 20)).resolves.toMatchObject({
      pointsRedeemed: 10,
      totalAmount: 17.5,
    });
    await expect(reprice(order, 1.6)).resolves.toMatchObject({
      pointsRedeemed: 6,
      discountAmount: 1.5,
      totalAmount: 0.1,
    });
  });

  it('recalculates a percentage promo and checks its minimum amount', async () => {
    const order = draft({
      promoCodeId: 'promo-1',
      discountAmount: new Decimal(10),
    });
    const promo = { type: 'PERCENTAGE', value: 10, minOrderAmount: 100 };
    await expect(reprice(order, 300, promo)).resolves.toMatchObject({
      discountAmount: 30,
      totalAmount: 270,
    });
    await expect(reprice(order, 99, promo)).resolves.toMatchObject({
      discountAmount: 0,
      totalAmount: 99,
    });
  });

  it('keeps the last promo discount after the promo is deleted', async () => {
    const order = draft({
      manualDiscount: new Decimal(5),
      discountAmount: new Decimal(25),
    });
    await expect(reprice(order, 300)).resolves.toMatchObject({
      discountAmount: 25,
      totalAmount: 275,
    });
  });
});

it('rounds half a cent up without floating point multiplication', () => {
  const sale = {
    subtotal: 100.5,
    taxRate: 1,
    pointsRedeemed: 0,
    pointValue: 1,
    promoDiscount: 0,
    manualDiscount: 0,
    taxInclusive: false,
  };
  expect(calculateSaleTotals(sale).taxAmount).toBe(1.01);
  expect(
    calculateSaleTotals({ ...sale, subtotal: 0.35, taxRate: 10 }).taxAmount,
  ).toBe(0.04);
  expect(maxPointsFor(9, 0, 0, 0)).toBe(0);
});
