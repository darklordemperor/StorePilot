jest.mock('../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateHeldCartDto } from './dto/held-cart.dto';
import { HELD_CART_LIMIT, HeldCartsService } from './held-carts.service';

describe('HeldCartsService', () => {
  const tx = {
    $queryRaw: jest.fn(),
    heldCart: { count: jest.fn(), create: jest.fn() },
  };
  const prisma = {
    heldCart: { findUnique: jest.fn(), deleteMany: jest.fn() },
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
  };
  const events = { emit: jest.fn() };
  const service = new HeldCartsService(prisma as never, events as never);
  const productId = '9a1f0f63-6ad4-4a2f-9a0c-1f4f0e0c7b11';
  const input = {
    branchId: productId,
    label: ' Malee ',
    form: {
      orderNumber: '',
      status: 'COMPLETED',
      paymentMethod: 'CASH',
      splitPayment: false,
      secondaryPaymentMethod: 'QR',
      secondaryPaymentAmount: '0',
      discountAmount: '0',
      promoCode: '',
      pointsToRedeem: '0',
      giftCardCode: '',
      lines: [{ productId, quantity: '2' }],
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    tx.$queryRaw.mockResolvedValue([{ storeId: 's-1' }]);
    tx.heldCart.count.mockResolvedValue(0);
  });

  it('keeps the cart in the store of its branch and tells the registers', async () => {
    tx.heldCart.create.mockResolvedValue({ storeId: 's-1', branchId: 'b-1' });
    await service.create(plainToInstance(CreateHeldCartDto, input), 'u-1');
    expect(tx.heldCart.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          storeId: 's-1',
          createdById: 'u-1',
          label: 'Malee',
        }) as unknown,
      }),
    );
    expect(events.emit).toHaveBeenCalledWith('s-1', 'HELD_CARTS_CHANGED', {
      branchId: 'b-1',
    });
  });

  it.each([
    [
      'a full branch',
      () => tx.heldCart.count.mockResolvedValue(HELD_CART_LIMIT),
      'already holds',
    ],
    [
      'an archived branch',
      () => tx.$queryRaw.mockResolvedValue([]),
      'active branch',
    ],
  ])('refuses %s', async (_name, prepare, message) => {
    prepare();
    await expect(
      service.create(plainToInstance(CreateHeldCartDto, input), 'u-1'),
    ).rejects.toThrow(message);
    expect(tx.heldCart.create).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('gives a cart only to the request that deleted it', async () => {
    const cart = { id: 'c-1', storeId: 's-1', branchId: 'b-1' };
    prisma.heldCart.findUnique.mockResolvedValue(cart);
    prisma.heldCart.deleteMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    expect(await service.take('c-1')).toBe(cart);
    await expect(service.take('c-1')).rejects.toThrow('already taken');
    expect(events.emit).toHaveBeenCalledTimes(1);
  });

  it('accepts the form as it was typed, but not one without items', async () => {
    const problems = (form: object) =>
      validate(
        plainToInstance(CreateHeldCartDto, {
          ...input,
          form: { ...input.form, ...form },
        }),
      );
    expect(await problems({})).toEqual([]);
    expect(await problems({ lines: [] })).toHaveLength(1);
    expect(await problems({ lines: [{ productId: 'x' }] })).toHaveLength(1);
  });
});
