import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityQueryDto, activityCategories } from './activity-query.dto';

@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: ActivityQueryDto) {
    if (query.startDate && query.endDate && query.startDate > query.endDate) {
      throw new BadRequestException('Choose a valid activity date range');
    }

    const start =
      query.startDate && new Date(`${query.startDate}T00:00:00+07:00`);
    const end = query.endDate && new Date(`${query.endDate}T00:00:00+07:00`);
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
        gte: start || undefined,
        lt: end ? new Date(end.getTime() + 86_400_000) : undefined,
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
}
