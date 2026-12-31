import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_TIMEZONE,
  resolveStoreTimezone,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import type { PrismaService } from '../prisma/prisma.service';
import type { BranchPerformanceQueryDto } from './dto/branch-performance-query.dto';
import { readBranchPerformance } from './branch-performance.query';

export function branchPerformanceRange(
  startDate: string,
  endDate: string,
  timeZone = DEFAULT_TIMEZONE,
) {
  const start = zonedDayStart(startDate, timeZone);
  const last = zonedDayStart(endDate, timeZone);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(last.getTime()) ||
    last < start
  ) {
    throw new BadRequestException(
      'Choose a valid branch performance date range',
    );
  }
  return { start, end: zonedNextDayStart(endDate, timeZone) };
}

export async function getBranchPerformance(
  db: PrismaService,
  query: BranchPerformanceQueryDto,
) {
  const timeZone = await resolveStoreTimezone(db, query.storeId);
  const { start, end } = branchPerformanceRange(
    query.startDate,
    query.endDate,
    timeZone,
  );
  const branches = await readBranchPerformance(
    db,
    query.storeId ?? null,
    start,
    end,
  );
  return { startDate: query.startDate, endDate: query.endDate, branches };
}
