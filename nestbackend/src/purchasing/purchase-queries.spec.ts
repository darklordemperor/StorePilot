import { PurchaseOrderStatus } from '../generated/prisma/enums';
import { purchaseListQuery } from './purchase-queries';
import { PurchaseDecimal, purchaseTotals } from './purchase-totals';

describe('Purchase read model', () => {
  it('keeps awaiting orders scoped and lets offset override the page', () => {
    const query = purchaseListQuery({
      view: 'awaiting',
      storeId: 'store',
      branchId: 'branch',
      offset: 0,
      page: 3,
      limit: 5,
    });
    expect(query.skip).toBe(0);
    expect(query.where).toMatchObject({
      supplier: { storeId: 'store' },
      branchId: 'branch',
      status: { in: ['ORDERED', 'PARTIALLY_RECEIVED'] },
    });
    expect(purchaseListQuery({}).where.status).toBeUndefined();
  });

  it('keeps the original amount when cancelling outstanding units', () => {
    const lines = [
      {
        quantity: 3,
        receivedQuantity: 1,
        unitCost: new PurchaseDecimal('0.10'),
      },
    ];
    expect(purchaseTotals(lines)).toEqual({
      remainingQuantity: 2,
      totalAmount: '0.30',
    });
    expect(purchaseTotals(lines, PurchaseOrderStatus.CANCELLED)).toEqual({
      remainingQuantity: 0,
      totalAmount: '0.30',
    });
  });
});
