import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { recordStockCountActivity } from '../activity/record-activity';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import type { Prisma } from '../generated/prisma/client';
import { StockCountStatus } from '../generated/prisma/enums';
import {
  InventoryDomainService,
  type TransactionClient,
} from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  OpenStockCountDto,
  ReviewStockCountDto,
  StockCountQueryDto,
  SubmitStockCountDto,
} from './dto/stock-count.dto';

const summaryIncludes = {
  branch: { select: { id: true, name: true, storeId: true } },
  _count: { select: { items: true } },
} satisfies Prisma.StockCountInclude;

const detailIncludes = {
  ...summaryIncludes,
  openedBy: { select: PUBLIC_USER_SELECT },
  submittedBy: { select: PUBLIC_USER_SELECT },
  reviewedBy: { select: PUBLIC_USER_SELECT },
  items: {
    orderBy: [{ product: { name: 'asc' } }, { productId: 'asc' }],
    select: {
      productId: true,
      product: { select: { name: true, sku: true } },
      expected: true,
      counted: true,
    },
  },
} satisfies Prisma.StockCountInclude;

function presentStockCount(
  count: Prisma.StockCountGetPayload<{ include: typeof detailIncludes }>,
) {
  return {
    ...count,
    items: count.items.map((line) => ({
      ...line,
      variance: line.counted === null ? null : line.counted - line.expected,
    })),
  };
}

@Injectable()
export class StockCountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryDomainService,
  ) {}

  findAll(query: StockCountQueryDto) {
    const search = query.search?.trim();
    return this.prisma.stockCount.findMany({
      where: {
        branchId: query.branchId,
        branch: query.storeId ? { storeId: query.storeId } : undefined,
        status: query.status,
        OR: search
          ? [
              { id: { contains: search, mode: 'insensitive' } },
              { branch: { name: { contains: search, mode: 'insensitive' } } },
            ]
          : undefined,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip:
        query.offset ??
        (query.page && query.limit
          ? (query.page - 1) * query.limit
          : undefined),
      take: query.limit,
      include: summaryIncludes,
    });
  }

  async findOne(id: string, tx: TransactionClient = this.prisma) {
    return presentStockCount(
      await tx.stockCount.findUniqueOrThrow({
        where: { id },
        include: detailIncludes,
      }),
    );
  }

  open({ branchId, productIds }: OpenStockCountDto, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const snapshot = await this.inventory.snapshotStockCount(
        tx,
        branchId,
        productIds,
      );
      const count = await tx.stockCount.create({
        data: {
          branchId,
          openedById: actorId,
          items: { createMany: { data: snapshot } },
        },
        include: detailIncludes,
      });
      return presentStockCount(count);
    });
  }

  submit(id: string, dto: SubmitStockCountDto, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const count = await this.lockCount(tx, id);
      const countedByProduct = new Map(
        dto.items.map((item) => [item.productId, item.counted]),
      );
      if (
        countedByProduct.size !== count.items.length ||
        count.items.some((item) => !countedByProduct.has(item.productId))
      ) {
        throw new BadRequestException(
          'Enter a quantity for every product in this count',
        );
      }
      if (count.status !== StockCountStatus.COUNTING) {
        if (
          count.items.every(
            (item) => item.counted === countedByProduct.get(item.productId),
          )
        )
          return this.findOne(id, tx);
        throw new ConflictException('This count has already been submitted');
      }

      const submitted = await tx.stockCount.update({
        where: { id },
        data: {
          status: StockCountStatus.PENDING_REVIEW,
          submittedAt: new Date(),
          submittedById: actorId,
          items: {
            update: dto.items.map(({ productId, counted }) => ({
              where: {
                stockCountId_productId: { stockCountId: id, productId },
              },
              data: { counted },
            })),
          },
        },
        include: detailIncludes,
      });
      return presentStockCount(submitted);
    });
  }

  review(
    id: string,
    { decision, reason }: ReviewStockCountDto,
    actorId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const count = await this.lockCount(tx, id);
      const status =
        decision === 'RECONCILE'
          ? StockCountStatus.RECONCILED
          : StockCountStatus.RECOUNT_REQUIRED;
      if (count.status === status && count.reviewReason === reason)
        return this.findOne(id, tx);
      if (count.status !== StockCountStatus.PENDING_REVIEW)
        throw new ConflictException(
          'Only counts awaiting review can be reviewed',
        );

      if (status === StockCountStatus.RECONCILED) {
        const items = count.items.map((item) => {
          if (item.counted === null)
            throw new ConflictException(
              'Submit all counted quantities before approving',
            );
          return { ...item, counted: item.counted };
        });
        await this.inventory.reconcileStockCount(
          tx,
          { stockCountId: id, branchId: count.branchId, items, reason },
          actorId,
        );
      }

      const reviewed = await tx.stockCount.update({
        where: { id },
        data: {
          status,
          reviewReason: reason,
          reviewedAt: new Date(),
          reviewedById: actorId,
        },
        include: detailIncludes,
      });
      await recordStockCountActivity(
        tx,
        status === StockCountStatus.RECONCILED
          ? 'STOCK_COUNT_RECONCILED'
          : 'STOCK_COUNT_RECOUNT_REQUESTED',
        actorId,
        {
          id: reviewed.id,
          branchId: reviewed.branchId,
          note: reason,
        },
      );
      return presentStockCount(reviewed);
    });
  }

  private async lockCount(tx: TransactionClient, id: string) {
    const locked = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT "id" FROM "StockCount" WHERE "id" = ${id} FOR UPDATE`;
    if (!locked.length) throw new NotFoundException('Stock count not found');
    return tx.stockCount.findUniqueOrThrow({
      where: { id },
      include: { items: true },
    });
  }
}
