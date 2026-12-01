import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  OpenStockCountDto,
  ReviewStockCountDto,
  SubmitStockCountDto,
} from './stock-count.dto';

describe('Stock count requests', () => {
  it('requires at least one distinct product for the starting snapshot', async () => {
    const branchId = randomUUID();
    const id = randomUUID();
    await expect(
      validate(
        plainToInstance(OpenStockCountDto, { branchId, productIds: [id] }),
      ),
    ).resolves.toEqual([]);
    for (const productIds of [[], [id, id], ['invalid']]) {
      await expect(
        validate(plainToInstance(OpenStockCountDto, { branchId, productIds })),
      ).resolves.not.toEqual([]);
    }
  });

  it('accepts an explicit zero and rejects missing, fractional, or negative counts', async () => {
    const productId = randomUUID();
    const dto = (counted: unknown) =>
      plainToInstance(SubmitStockCountDto, { items: [{ productId, counted }] });
    await expect(validate(dto(0))).resolves.toEqual([]);
    for (const counted of [undefined, null, -1, 0.5, '0']) {
      await expect(validate(dto(counted))).resolves.not.toEqual([]);
    }
  });

  it('requires a supported decision and a nonblank reason', async () => {
    const review = plainToInstance(ReviewStockCountDto, {
      decision: 'RECOUNT',
      reason: ' Stock changed ',
    });
    expect(review.reason).toBe('Stock changed');
    await expect(validate(review)).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(ReviewStockCountDto, {
          decision: 'RECONCILE',
          reason: '   ',
        }),
      ),
    ).resolves.not.toEqual([]);
    await expect(
      validate(
        plainToInstance(ReviewStockCountDto, {
          decision: 'NO_OP',
          reason: 'Count checked',
        }),
      ),
    ).resolves.not.toEqual([]);
  });
});
