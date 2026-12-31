import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { recordCatalogArchiveActivity } from '../activity/record-activity';
import type { CurrentUser } from '../auth/current-user.decorator';
import { uploadImage } from './product-image';
import { priceHistory } from './price-history';
import type { Prisma } from '../generated/prisma/client';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import { InventoryDomainService } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import { BulkPriceUpdateDto } from './dto/bulk-price-update.dto';
import { CreateProductDto } from './dto/create-product.dto';
import { ImportProductsDto } from './dto/import-products.dto';
import type { ProductsQueryDto } from './dto/products-query.dto';
import { SellableProductsQueryDto } from './dto/sellable-products-query.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { catalogErrors, insertCatalog, normalizeRows } from './catalog-import';
import { productListQuery } from './product-queries';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly inventoryDomain?: InventoryDomainService,
  ) {}

  create(dto: CreateProductDto) {
    const { bundleComponents, ...data } = dto;
    if (bundleComponents?.length) {
      const componentIds = new Set(
        bundleComponents.map((component) => component.componentProductId),
      );
      if (componentIds.size !== bundleComponents.length) {
        throw new BadRequestException(
          'Bundle components must not contain duplicate products',
        );
      }
    }
    return this.prisma.product.create({
      data: {
        ...data,
        ...(bundleComponents?.length
          ? {
              isBundle: true,
              bundleItems: { create: bundleComponents },
            }
          : {}),
      },
    });
  }

  /** Every match, or one page of them. `stock` is the total of all branches. */
  async findAll(query: ProductsQueryDto = {}) {
    const products = await this.prisma.product.findMany(
      productListQuery(query),
    );
    if (!products.length) return [];
    // Aggregate only this page. The unique (productId, branchId) index
    // already covers lookups by productId.
    const totals = await this.prisma.inventoryStock.groupBy({
      by: ['productId'],
      where: { productId: { in: products.map(({ id }) => id) } },
      _sum: { quantity: true },
    });
    const stock = new Map(
      totals.map((row) => [row.productId, row._sum.quantity ?? 0]),
    );
    return products.map((product) => ({
      ...product,
      stock: stock.get(product.id) ?? 0,
    }));
  }

  /** What an order form needs, without loading the whole catalogue. */
  async findSellable(query: SellableProductsQueryDto) {
    const limit = query.limit ?? 20;
    const search = query.search?.trim();
    const sellable: Prisma.ProductWhereInput = {
      storeId: query.storeId,
      isActive: true,
      archivedAt: null,
      ...(query.ids ? { id: { in: query.ids } } : {}),
    };
    const select = {
      id: true,
      sku: true,
      barcode: true,
      name: true,
      price: true,
      storeId: true,
      inventoryStock: {
        where: { branchId: query.branchId },
        select: { quantity: true },
      },
    } satisfies Prisma.ProductSelect;
    const matches = (
      filter: Prisma.StringFilter,
    ): Prisma.ProductWhereInput[] => [{ sku: filter }, { barcode: filter }];

    // A scanned code must come first, however many names contain it.
    const exact = search
      ? await this.prisma.product.findMany({
          where: {
            ...sellable,
            OR: matches({ equals: search, mode: 'insensitive' }),
          },
          take: limit,
          select,
        })
      : [];
    const others = await this.prisma.product.findMany({
      where: {
        ...sellable,
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                ...matches({ contains: search, mode: 'insensitive' }),
              ],
              NOT: { id: { in: exact.map(({ id }) => id) } },
            }
          : {}),
      },
      take: (query.ids?.length ?? limit) + 1,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select,
    });
    const found = [...exact, ...others];
    const size = query.ids?.length ?? limit;
    return {
      items: found.slice(0, size).map(({ inventoryStock, ...product }) => ({
        ...product,
        quantity: query.branchId
          ? inventoryStock.reduce((sum, row) => sum + row.quantity, 0)
          : null,
      })),
      hasMore: found.length > size,
    };
  }

  findOne(id: string) {
    return this.prisma.product.findUniqueOrThrow({
      where: { id },
      include: {
        store: true,
        category: true,
        inventoryStock: { include: { branch: true } },
      },
    });
  }

  uploadImage(id: string, dataUrl: string, user?: CurrentUser) {
    return uploadImage(this.prisma, id, dataUrl, user);
  }

  priceHistory(id: string, user?: CurrentUser) {
    return priceHistory(this.prisma, id, user);
  }

  async update(id: string, dto: UpdateProductDto, actorId?: string) {
    const { bundleComponents, priceChangeReason, ...data } = dto;
    if (bundleComponents?.some((c) => c.componentProductId === id)) {
      throw new BadRequestException('A bundle cannot include itself');
    }
    const trackPricing =
      (dto.price !== undefined || dto.cost !== undefined) &&
      'findUnique' in this.prisma.product &&
      'productPriceHistory' in this.prisma &&
      Boolean(this.prisma.productPriceHistory);
    const previous = trackPricing
      ? await this.prisma.product.findUnique({
          where: { id },
          select: { price: true, cost: true },
        })
      : null;

    const updated = await this.prisma.product.update({
      where: { id, archivedAt: null },
      data: {
        ...data,
        ...(bundleComponents !== undefined
          ? {
              bundleItems: {
                deleteMany: {},
                create: bundleComponents,
              },
            }
          : {}),
      },
    });

    if (previous) {
      const oldPrice = Number(previous.price);
      const newPrice = Number(updated.price ?? oldPrice);
      const oldCost = Number(previous.cost);
      const newCost = Number(updated.cost ?? oldCost);
      if (oldPrice !== newPrice || oldCost !== newCost) {
        await this.prisma.productPriceHistory.create({
          data: {
            productId: id,
            oldPrice,
            newPrice,
            oldCost,
            newCost,
            reason: priceChangeReason?.trim() || 'Manual catalog update',
            actorId: actorId ?? null,
          },
        });
      }
    }
    return updated;
  }

  async bulkUpdatePrice(dto: BulkPriceUpdateDto, actorId?: string) {
    const reason = dto.reason.trim();
    if (!Number.isFinite(dto.delta) || dto.delta === 0) {
      throw new BadRequestException('Price delta must be a non-zero number');
    }
    return this.prisma.$transaction(async (tx) => {
      const targets = await tx.product.findMany({
        where: {
          storeId: dto.storeId,
          archivedAt: null,
          isActive: true,
          ...(dto.categoryId ? { categoryId: dto.categoryId } : {}),
        },
        select: { id: true, price: true, cost: true },
      });
      let updatedCount = 0;
      let skippedCount = 0;
      for (const product of targets) {
        const oldPrice = Number(product.price);
        const oldCost = Number(product.cost);
        const rawNext =
          dto.mode === 'PERCENTAGE'
            ? oldPrice * (1 + dto.delta / 100)
            : oldPrice + dto.delta;
        const newPrice = Math.max(0, Math.round(rawNext * 100) / 100);
        if (newPrice === oldPrice) {
          skippedCount += 1;
          continue;
        }
        await tx.product.update({
          where: { id: product.id },
          data: { price: newPrice },
        });
        await tx.productPriceHistory.create({
          data: {
            productId: product.id,
            oldPrice,
            newPrice,
            oldCost,
            newCost: oldCost,
            reason,
            actorId: actorId ?? null,
          },
        });
        updatedCount += 1;
      }
      return { updatedCount, skippedCount };
    });
  }

  remove(id: string, actorId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const archived = await tx.product.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: new Date(), isActive: false },
      });
      if (archived.count) {
        const outstanding = await tx.purchaseOrderLine.findFirst({
          where: {
            productId: id,
            purchaseOrder: {
              status: {
                in: [
                  PurchaseOrderStatus.ORDERED,
                  PurchaseOrderStatus.PARTIALLY_RECEIVED,
                ],
              },
            },
            receivedQuantity: { lt: tx.purchaseOrderLine.fields.quantity },
          },
          select: { productId: true },
        });
        if (outstanding) {
          throw new ConflictException(
            'Receive outstanding purchase quantities before archiving this product',
          );
        }
      }
      const product = await tx.product.findUniqueOrThrow({ where: { id } });
      if (archived.count) {
        await recordCatalogArchiveActivity(
          tx,
          'PRODUCT_ARCHIVED',
          actorId ?? null,
          {
            id: product.id,
            label: product.name,
            storeId: product.storeId,
          },
        );
      }
      return product;
    });
  }

  restore(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const restored = await tx.product.updateMany({
        where: { id, archivedAt: { not: null } },
        data: { archivedAt: null, isActive: true },
      });
      const product = await tx.product.findUniqueOrThrow({ where: { id } });
      if (restored.count) {
        await recordCatalogArchiveActivity(tx, 'PRODUCT_RESTORED', actorId, {
          id: product.id,
          label: product.name,
          storeId: product.storeId,
        });
      }
      return product;
    });
  }

  async importCatalog(input: ImportProductsDto, actorId: string) {
    const dto = { ...input, rows: normalizeRows(input.rows) };
    const errors = await catalogErrors(this.prisma, dto);
    const validCount = dto.rows.length - errors.length;
    if (dto.dryRun || errors.length > 0) {
      return {
        dryRun: Boolean(dto.dryRun),
        validCount,
        errorCount: errors.length,
        createdCount: 0,
        errors,
      };
    }
    const createdCount = await this.prisma.$transaction((tx) =>
      insertCatalog(tx, dto, actorId, this.inventoryDomain),
    );

    return {
      dryRun: false,
      validCount,
      errorCount: 0,
      createdCount,
      errors: [],
    };
  }
}
