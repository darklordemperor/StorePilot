import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CurrentUser } from '../auth/current-user.decorator';
import { resolveTenantStoreId } from '../common/tenant-scope';
import {
  resolvePaginationSkip,
  resolveCursorOption,
} from '../common/dto/pagination-query.dto';
import {
  resolveStoreTimezone,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import { PrismaService } from '../prisma/prisma.service';
import type { FinanceQuery, ReviewFindingDto } from './finance.dto';

function scope(actor: CurrentUser, query: FinanceQuery) {
  const storeId = resolveTenantStoreId(actor, query.storeId);
  if (!storeId) throw new BadRequestException('Select a store');
  return { storeId, branchId: query.branchId ?? undefined };
}

@Injectable()
export class FinanceService {
  constructor(private readonly db: PrismaService) {}
  async list(query: FinanceQuery, actor: CurrentUser) {
    const tenant = scope(actor, query);
    const timezone = await resolveStoreTimezone(this.db, tenant.storeId);
    const gte = query.startDate
      ? zonedDayStart(query.startDate, timezone)
      : undefined;
    const lt = query.endDate
      ? zonedNextDayStart(query.endDate, timezone)
      : undefined;
    if (gte && lt && gte >= lt)
      throw new BadRequestException('Invalid date range');
    const limit = query.limit ?? 20;
    const [scan, items] = await this.db.$transaction([
      this.db.financeScan.findUnique({ where: { storeId: tenant.storeId } }),
      this.db.financeFinding.findMany({
        where: { ...tenant, lastSeen: { gte, lt } },
        orderBy: [{ lastSeen: 'desc' }, { id: 'asc' }],
        cursor: resolveCursorOption(query),
        skip: resolvePaginationSkip({ ...query, limit }),
        take: limit + 1,
      }),
    ]);
    return {
      scan,
      items: items.slice(0, limit),
      hasNext: items.length > limit,
    };
  }
  async detail(id: string, query: FinanceQuery, actor: CurrentUser) {
    const limit = query.limit ?? 10;
    const item = await this.db.financeFinding.findFirst({
      where: { ...scope(actor, query), id },
      include: {
        reviews: {
          orderBy: { version: 'desc' },
          take: limit + 1,
          skip: resolvePaginationSkip({ ...query, limit }),
          cursor: resolveCursorOption(query),
        },
      },
    });
    if (!item) throw new NotFoundException('Finding not found');
    return {
      ...item,
      reviews: item.reviews.slice(0, limit),
      hasNext: item.reviews.length > limit,
    };
  }
  review(
    id: string,
    query: FinanceQuery,
    body: ReviewFindingDto,
    actor: CurrentUser,
  ) {
    const where = { ...scope(actor, query), id };
    return this.db.$transaction(async (tx) => {
      const item = await tx.financeFinding.findFirst({ where });
      if (!item) throw new NotFoundException('Finding not found');
      const updated = await tx.financeFinding.updateMany({
        where: {
          ...where,
          version: body.version,
          reviewedAt: null,
          clearedAt: null,
        },
        data: { reviewedAt: new Date() },
      });
      if (!updated.count)
        throw new ConflictException('Finding changed or already reviewed');
      return tx.financeReview.create({
        data: {
          findingId: id,
          actorId: actor.userId,
          note: body.note.trim(),
          version: body.version,
          expected: item.expected,
          actual: item.actual,
        },
      });
    });
  }
}
