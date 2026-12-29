import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { resolvePaginationSkip } from '../common/dto/pagination-query.dto';
import { resolveStoreTimezone } from '../common/timezone';
import {
  aging,
  demand,
  forecastSales,
  observationWindow,
  reorder,
} from './forecast';
import { dailySales, stockHistory } from './forecast-data';
import { anomalies } from './anomalies';
import type { ForecastQuery } from './dto/forecast-query.dto';
import { profitability } from './profitability';
import { segments } from './segments';

export function forecastReport(db: PrismaService, query: ForecastQuery) {
  const {
    storeId,
    branchId,
    leadDays = 7,
    safetyDays = 3,
    idleDays = 90,
    limit = 50,
  } = query;
  if (!storeId || !branchId)
    throw new BadRequestException('Select a store and branch');
  const skip = resolvePaginationSkip({ ...query, limit }) ?? 0;
  return db.$transaction(
    async (tx) => {
      const branch = await tx.branch.findFirst({
        where: { id: branchId, storeId, archivedAt: null },
        select: { id: true },
      });
      if (!branch) throw new NotFoundException('Branch not found');
      const timezone = await resolveStoreTimezone(tx, storeId);
      const window = observationWindow(new Date(), timezone);
      const { start, until } = window;
      const daily = await dailySales(tx, storeId, branchId, window);
      const sales = forecastSales(daily, window);
      const rows = await stockHistory(
        tx,
        storeId,
        branchId,
        window,
        limit,
        skip,
      );
      const items = rows.slice(0, limit).map((row) => {
        const forecast = demand(row, until, sales.audit);
        const age = aging(row, until, idleDays);
        const { productId, sku, quantity, incoming, minimum, target } = row;
        return {
          productId,
          sku,
          quantity,
          incoming,
          minimum,
          target,
          forecast,
          age,
          reorder:
            age.status === 'DEAD'
              ? null
              : reorder(row, forecast, leadDays + safetyDays),
        };
      });
      return {
        storeId,
        branchId,
        timezone,
        start,
        until,
        leadDays,
        safetyDays,
        idleDays,
        ...sales,
        anomalies: anomalies(daily, until),
        storeSegments: await segments(tx, storeId, window),
        margins: await profitability(
          tx,
          storeId,
          branchId,
          window,
          skip,
          limit,
        ),
        items,
        hasNext: rows.length > limit,
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
