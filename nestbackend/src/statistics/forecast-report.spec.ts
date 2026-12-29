jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ForecastQuery } from './dto/forecast-query.dto';
import { StatisticsController } from './statistics.controller';
import { StatisticsService } from './statistics.service';

function setup() {
  const tx = {
    store: { findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }) },
    branch: { findFirst: jest.fn().mockResolvedValue({ id: 'b' }) },
    $queryRaw: jest.fn(),
  };
  const db = { $transaction: (run: (db: typeof tx) => unknown) => run(tx) };
  return {
    tx,
    api: new StatisticsController(new StatisticsService(db as never)),
  };
}
const actor = {
  userId: 'u',
  email: 'user@local',
  role: 'MANAGER',
  storeId: 's',
};
const query = { branchId: 'b' };

it('requires a scoped active branch before reading any totals', async () => {
  const { tx, api } = setup();
  expect(() => api.forecast({ ...query, storeId: 'z' }, actor)).toThrow(
    ForbiddenException,
  );
  expect(() =>
    api.forecast(query, { ...actor, role: 'OWNER', storeId: undefined }),
  ).toThrow(BadRequestException);
  tx.branch.findFirst.mockResolvedValue(null);
  await expect(api.forecast(query, actor)).rejects.toThrow(NotFoundException);
  expect(tx.$queryRaw).not.toHaveBeenCalled();
});

it('converts policy fields and rejects missing or excessive parameters', () => {
  const dto = plainToInstance(ForecastQuery, {
    leadDays: '90',
    safetyDays: '0',
    idleDays: '365',
    page: '2',
    limit: '101',
  });
  expect(dto).toMatchObject({
    leadDays: 90,
    safetyDays: 0,
    idleDays: 365,
    page: 2,
  });
  expect(
    validateSync(dto)
      .map((e) => e.property)
      .sort(),
  ).toEqual(['branchId', 'limit']);
});

it('shares one read snapshot and suppresses orders for dormant products', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-03-10T10:00Z'));
  try {
    const { tx, api } = setup();
    const rows = Array.from({ length: 28 }, (_, i) => ({
      day: new Date(Date.UTC(2026, 2, 9 - i)).toISOString().slice(0, 10),
      net: '7.20',
      invalid: 0,
    }));
    const item = {
      sku: 'tea',
      productId: 'p',
      stocked: '2025-01-01',
      units: 28,
      invalidUnits: 0,
      quantity: 1,
      incoming: 2,
      cost: '5.10',
      minimum: 1,
      target: 2,
      lastSale: '2026-03-09',
    };
    tx.$queryRaw
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([
        item,
        { ...item, lastSale: null, units: 0 },
        item,
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const report = await api.forecast(
      { ...query, limit: 2, leadDays: 8, safetyDays: 0 },
      actor,
    );
    expect(tx.branch.findFirst).toHaveBeenCalledWith({
      where: { storeId: 's', id: 'b', archivedAt: null },
      select: { id: true },
    });
    expect(report).toMatchObject({
      hasNext: true,
      sales: { days7: '50.40' },
      items: [
        { reorder: { suggested: 5 } },
        { age: { status: 'DEAD' }, reorder: null },
      ],
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(4);
  } finally {
    jest.useRealTimers();
  }
});
