import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreatePurchaseOrderDto,
  ReceivePurchaseOrderDto,
} from './purchase-order.dto';
import { UpdateSupplierDto } from './supplier.dto';

describe('Purchasing requests', () => {
  it('trims the order number and validates decimal costs and quantities on each line', async () => {
    const fields = {
      orderNumber: '  PO-42 ',
      branchId: randomUUID(),
      supplierId: randomUUID(),
    };
    const item = { productId: randomUUID(), quantity: 2, unitCost: 0.05 };
    const valid = plainToInstance(CreatePurchaseOrderDto, {
      ...fields,
      items: [item],
    });
    expect(valid.orderNumber).toBe('PO-42');
    await expect(validate(valid)).resolves.toEqual([]);
    for (const wrong of [
      { quantity: 0 },
      { quantity: 2.5 },
      { unitCost: 0.005 },
      { unitCost: -1 },
    ]) {
      const invalid = plainToInstance(CreatePurchaseOrderDto, {
        ...fields,
        items: [{ ...item, ...wrong }],
      });
      await expect(validate(invalid)).resolves.not.toEqual([]);
    }
  });

  it('requires a UUID delivery reference and distinct products', async () => {
    const item = { productId: randomUUID(), quantity: 1 };
    const fields = { receiptId: randomUUID(), items: [item] };
    await expect(
      validate(plainToInstance(ReceivePurchaseOrderDto, fields)),
    ).resolves.toEqual([]);
    expect(
      plainToInstance(ReceivePurchaseOrderDto, {
        ...fields,
        receiptId: fields.receiptId.toUpperCase(),
      }).receiptId,
    ).toBe(fields.receiptId);
    for (const wrong of [
      { receiptId: 'duplicate' },
      { items: [] },
      { items: [item, item] },
    ]) {
      await expect(
        validate(
          plainToInstance(ReceivePurchaseOrderDto, { ...fields, ...wrong }),
        ),
      ).resolves.not.toEqual([]);
    }
  });

  it('allows clearing supplier contacts while requiring a name when supplied', async () => {
    const patch = plainToInstance(UpdateSupplierDto, {
      phone: null,
      email: null,
    });
    await expect(validate(patch, { whitelist: true })).resolves.toEqual([]);
    expect(patch).toMatchObject({ phone: null, email: null });
    for (const name of [null, '   ']) {
      await expect(
        validate(plainToInstance(UpdateSupplierDto, { name })),
      ).resolves.not.toEqual([]);
    }
  });
});
