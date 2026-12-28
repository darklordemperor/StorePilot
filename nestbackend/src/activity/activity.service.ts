import { BadRequestException, Injectable } from '@nestjs/common';
import { ApiErrorLog } from '../common/filters/api-error-log';
import {
  resolveStoreTimezone,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ActivityQueryDto,
  ApiErrorLookupQueryDto,
  activityCategories,
} from './activity-query.dto';

@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: ActivityQueryDto) {
    if (query.startDate && query.endDate && query.startDate > query.endDate) {
      throw new BadRequestException('Choose a valid activity date range');
    }

    const timeZone =
      query.startDate || query.endDate
        ? await resolveStoreTimezone(this.prisma, query.storeId)
        : undefined;
    const start = query.startDate
      ? zonedDayStart(query.startDate, timeZone)
      : undefined;
    const endExclusive = query.endDate
      ? zonedNextDayStart(query.endDate, timeZone)
      : undefined;
    const search = query.search?.trim();
    const contains = search
      ? {
          contains: search.replace(/[\\%_]/g, '\\$&'),
          mode: 'insensitive' as const,
        }
      : undefined;
    const where: Prisma.ActivityEventWhereInput = {
      action: query.category
        ? { in: activityCategories[query.category] }
        : undefined,
      createdAt: {
        gte: start,
        lt: endExclusive,
      },
      storeId: query.storeId,
      AND: [
        ...(query.branchId
          ? [
              {
                OR: [
                  { branchId: query.branchId },
                  { destinationId: query.branchId },
                ],
              },
            ]
          : []),
        ...(contains
          ? [
              {
                OR: [
                  { id: contains },
                  { actorName: contains },
                  { actorId: contains },
                  { subjectLabel: contains },
                  { subjectId: contains },
                  { relatedId: contains },
                  { branchName: contains },
                  { destinationName: contains },
                  { note: contains },
                ],
              },
            ]
          : []),
      ],
    };
    const limit = query.limit ?? 50;
    const offset = query.offset ?? ((query.page ?? 1) - 1) * limit;
    const results = await this.prisma.activityEvent.findMany({
      where,
      skip: offset,
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return { events: results.slice(0, limit), hasMore: results.length > limit };
  }

  async findApiErrors(query: ApiErrorLookupQueryDto, storeId?: string) {
    const log = new ApiErrorLog();
    const entries = await log.readRecent({
      storeId,
      errorId: query.errorId,
      statusCode: query.statusCode,
      limit: query.limit ?? 50,
    });
    return { entries };
  }
}
