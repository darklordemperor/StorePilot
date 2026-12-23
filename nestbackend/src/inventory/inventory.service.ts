import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import {
  PaginationQueryDto,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { CreateInventoryStockDto } from './dto/create-inventory-stock.dto';
import { SaveReorderRuleDto } from './dto/save-reorder-rule.dto';
import type { StockLevelsQueryDto } from './dto/stock-levels-query.dto';
import { UpdateInventoryStockDto } from './dto/update-inventory-stock.dto';
import { findStockLevels, summarizeStock } from './stock-levels';
import { InventoryDomainService } from './inventory-domain.service';

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryDomainService: InventoryDomainService,
    @Optional() private readonly webhooksService?: WebhooksService,
  ) {}

  create(dto: CreateInventoryStockDto, userId: string) {
    return this.prisma.$transaction((tx) =>
      this.inventoryDomainService.createBalance(tx, dto, userId),
    );
  }

  findAll(query?: PaginationQueryDto) {
    const where: Record<string, unknown> = {};

    if (query?.branchId) {
      where.branchId = query.branchId;
    }

    if (query?.storeId) {
      where.product = { storeId: query.storeId };
    }

    if (query?.search?.trim()) {
      const search = query.search.trim();
      where.product = {
        ...(where.product as Record<string, unknown> | undefined),
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { sku: { contains: search, mode: 'insensitive' } },
        ],
      };
    }

    return this.prisma.inventoryStock.findMany({
      where,
      take: query?.limit,
      skip: resolvePaginationSkip(query),
      orderBy: { updatedAt: 'desc' },
      include: { product: true, branch: true },
    });
  }

  findOne(id: string) {
    return this.prisma.inventoryStock.findUniqueOrThrow({
      where: { id },
      include: { product: true, branch: true },
    });
  }

  findLevels(query: StockLevelsQueryDto) {
    return findStockLevels(this.prisma, query);
  }

  summarize(query: StockLevelsQueryDto) {
    return summarizeStock(this.prisma, query);
  }

  findReorderRules(query: PaginationQueryDto) {
    const search = query.search?.trim();
    const product: Prisma.ProductWhereInput = { storeId: query.storeId };
    if (search) {
      product.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { sku: { contains: search, mode: 'insensitive' } },
      ];
    }
    const skip =
      query.offset ??
      (query.page && query.limit ? (query.page - 1) * query.limit : undefined);
    return this.prisma.inventoryReorderRule.findMany({
      where: { branchId: query.branchId, product },
      include: { product: true, branch: true },
      orderBy: [{ branchId: 'asc' }, { productId: 'asc' }],
      take: query.limit,
      skip,
    });
  }

  saveReorderRule(dto: SaveReorderRuleDto) {
    const { productId, branchId, minimum, target } = dto;
    if (target <= minimum)
      throw new BadRequestException('The stock target must exceed the minimum');

    return this.prisma.$transaction(async (tx) => {
      const branches = await tx.$queryRaw<Array<{ storeId: string }>>`
        SELECT "storeId" FROM "Branch" WHERE "id" = ${branchId} AND "archivedAt" IS NULL FOR SHARE
      `;
      const branch = branches[0];
      if (!branch) throw new BadRequestException('Choose an active branch');

      const products = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Product" WHERE "id" = ${productId} AND "storeId" = ${branch.storeId}
          AND "isActive" AND "archivedAt" IS NULL FOR SHARE
      `;
      if (!products.length)
        throw new BadRequestException(
          'Choose an active product from the branch’s store',
        );

      return tx.inventoryReorderRule.upsert({
        where: { productId_branchId: { productId, branchId } },
        create: { productId, branchId, minimum, target },
        update: { minimum, target },
      });
    });
  }

  async update(id: string, dto: UpdateInventoryStockDto, userId: string) {
    const { quantity } = dto;
    if (quantity == null) {
      return this.prisma.inventoryStock.findUniqueOrThrow({ where: { id } });
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await this.inventoryDomainService.updateBalance(
        tx,
        id,
        quantity,
        userId,
      );
      const { productId, branchId } = updated;
      const [level] = this.webhooksService
        ? (await findStockLevels(tx, { productId, branchId })).items
        : [];
      if (level?.isLow && this.webhooksService) {
        const branch = await tx.branch.findUnique({
          where: { id: updated.branchId },
          select: { storeId: true },
        });
        if (branch) {
          await this.webhooksService.dispatch(
            branch.storeId,
            'LOW_STOCK',
            {
              productId: updated.productId,
              branchId: updated.branchId,
              quantity: updated.quantity,
            },
            tx,
          );
        }
      }
      return updated;
    });
  }

  remove(id: string, userId: string) {
    return this.prisma.$transaction((tx) =>
      this.inventoryDomainService.removeBalance(tx, id, userId),
    );
  }
}
