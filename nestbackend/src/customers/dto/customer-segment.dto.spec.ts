import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateCustomerSegmentDto,
  CustomerDirectoryQueryDto,
  CustomerSegmentRulesDto,
} from './customer-segment.dto';

describe('Customer segment requests', () => {
  it('trims a name and accepts a repeat-purchase rule with a two-decimal minimum', async () => {
    const command = plainToInstance(CreateCustomerSegmentDto, {
      storeId: randomUUID(),
      name: ' Repeat buyers ',
      minimumPurchases: 2,
      minimumNetSpend: 15.25,
    });
    expect(command.name).toBe('Repeat buyers');
    await expect(validate(command)).resolves.toEqual([]);
  });

  it('rejects missing rules, blank names, negative counts, and sub-cent thresholds', async () => {
    const valid = {
      name: 'Repeat buyers',
      minimumPurchases: 2,
      minimumNetSpend: 15.25,
    };
    for (const change of [
      { name: ' ' },
      { minimumPurchases: undefined },
      { minimumPurchases: -1 },
      { minimumPurchases: 1.5 },
      { minimumNetSpend: 0.001 },
    ]) {
      await expect(
        validate(
          plainToInstance(CustomerSegmentRulesDto, { ...valid, ...change }),
        ),
      ).resolves.not.toEqual([]);
    }
  });

  it('validates segment references together with the shared pagination rules', async () => {
    const query = plainToInstance(CustomerDirectoryQueryDto, {
      segmentId: randomUUID(),
      page: '2',
      limit: '20',
    });
    expect(query).toMatchObject({ page: 2, limit: 20 });
    await expect(validate(query)).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(CustomerDirectoryQueryDto, {
          segmentId: 'bad',
          limit: '101',
        }),
      ),
    ).resolves.not.toEqual([]);
  });
});
