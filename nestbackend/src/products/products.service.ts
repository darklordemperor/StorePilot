import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { recordCatalogArchiveActivity } from '../activity/record-activity';
import type { CurrentUser } from '../auth/current-user.decorator';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import {
  deleteReplacedImage,
  saveImageReference,
} from '../common/image-upload.util';
import { assertStoreAccess } from '../common/tenant-scope';
import {
  resolveCursorOption,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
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

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly inventoryDomain?: InventoryDomainService,
  ) {}

  create(dto: CreateProductDto) {
    const { bundleComponents, ...data } = dto;
    if (bundleComponents?.length) {
      const seen = new Set(bundleComponents.map((c) => c.componentProductId));
      if (seen.size !== bundleComponents.length) {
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
    const search = query.search?.trim();
    const contains = { contains: search, mode: 'insensitive' as const };
    const cursor = resolveCursorOption(query);
    const products = await this.prisma.product.findMany({
      where: {
        storeId: query.storeId,
        categoryId: query.categoryId,
        archivedAt:
          query.view && (query.view === 'archived' ? { not: null } : null),
        isBundle: query.usableAs ? false : undefined,
        parentProductId: query.usableAs === 'parent' ? null : undefined,
        OR: search
          ? [
              { name: contains },
              { sku: contains },
              { barcode: contains },
              { description: contains },
              { category: { name: contains } },
            ]
          : undefined,
      },
      take: query.limit ?? 50,
      skip: resolvePaginationSkip({ ...query, limit: query.limit ?? 50 }),
      ...(cursor ? { cursor } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        store: { select: { id: true, name: true, code: true } },
        category: { select: { id: true, name: true } },
      },
    });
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

  async uploadImage(id: string, dataUrl: string, user?: CurrentUser) {
    const existing = await this.prisma.product.findUnique({
      where: { id },
      select: { storeId: true, imageUrl: true },
    });
    if (!existing) {
      throw new NotFoundException('Product not found');
    }
    if (user) assertStoreAccess(user, existing.storeId);
    const updated = await saveImageReference(
      {
        id,
        dataUrl,
        subdir: 'products',
        publicPrefix: '/api/products/images',
        label: 'Product image',
      },
      (storedUrl) =>
        this.prisma.product.update({
          where: { id, archivedAt: null },
          data: { imageUrl: storedUrl },
        }),
      (imageUrl) => this.prisma.product.count({ where: { imageUrl } }),
    );
    await deleteReplacedImage({
      id,
      previousUrl: existing.imageUrl,
      currentUrl: updated.imageUrl,
      subdir: 'products',
      publicPrefix: '/api/products/images',
      countUses: (imageUrl) =>
        this.prisma.product.count({ where: { imageUrl } }),
    });
    return updated;
  }

  async priceHistory(id: string, user?: CurrentUser) {
    if (user && 'findUnique' in this.prisma.product) {
      const product = await this.prisma.product.findUnique({
        where: { id },
        select: { storeId: true },
      });
      if (!product) {
        throw new NotFoundException('Product not found');
      }
      assertStoreAccess(user, product.storeId);
    }
    return this.prisma.productPriceHistory.findMany({
      where: { productId: id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: { actor: { select: PUBLIC_USER_SELECT } },
    });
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

  async importCatalog(dto: ImportProductsDto, actorId: string) {
    const errors: Array<{ row: number; sku: string; message: string }> = [];
    const seenSkus = new Set<string>();
    const normalizedSkus: string[] = [];
    const needsOpeningStock = dto.rows.some((r) => (r.openingStock ?? 0) > 0);

    if (needsOpeningStock && !dto.branchId) {
      throw new BadRequestException(
        'Choose a branch when importing opening stock quantities',
      );
    }

    if (dto.branchId) {
      const branch = await this.prisma.branch.findFirst({
        where: { id: dto.branchId, storeId: dto.storeId, archivedAt: null },
        select: { id: true },
      });
      if (!branch) {
        throw new BadRequestException(
          'Choose an active branch from the selected store',
        );
      }
    }

    dto.rows.forEach((row, index) => {
      const skuKey = row.sku.toLowerCase();
      if (seenSkus.has(skuKey)) {
        errors.push({
          row: index + 1,
          sku: row.sku,
          message: 'Duplicate SKU inside import file',
        });
      } else {
        seenSkus.add(skuKey);
        normalizedSkus.push(row.sku);
      }
    });

    const existing = normalizedSkus.length
      ? await this.prisma.product.findMany({
          where: { storeId: dto.storeId, sku: { in: normalizedSkus } },
          select: { sku: true },
        })
      : [];
    const existingSet = new Set(existing.map((p) => p.sku.toLowerCase()));
    dto.rows.forEach((row, index) => {
      if (existingSet.has(row.sku.toLowerCase())) {
        errors.push({
          row: index + 1,
          sku: row.sku,
          message: 'SKU already exists in this store',
        });
      }
    });

    const validCount = Math.max(0, dto.rows.length - errors.length);
    if (dto.dryRun || errors.length > 0) {
      return {
        dryRun: Boolean(dto.dryRun),
        validCount,
        errorCount: errors.length,
        createdCount: 0,
        errors,
      };
    }

    const createdCount = await this.prisma.$transaction(async (tx) => {
      const categoryNames = [
        ...new Set(
          dto.rows
            .map((r) => r.categoryName?.trim())
            .filter((name): name is string => Boolean(name)),
        ),
      ];
      const existingCats = categoryNames.length
        ? await tx.category.findMany({
            where: { storeId: dto.storeId, name: { in: categoryNames } },
            select: { id: true, name: true },
          })
        : [];
      const catByName = new Map(existingCats.map((c) => [c.name, c.id]));
      for (const name of categoryNames) {
        if (!catByName.has(name)) {
          const created = await tx.category.create({
            data: { storeId: dto.storeId, name },
            select: { id: true, name: true },
          });
          catByName.set(created.name, created.id);
        }
      }

      let count = 0;
      for (const row of dto.rows) {
        const product = await tx.product.create({
          data: {
            storeId: dto.storeId,
            sku: row.sku,
            name: row.name,
            price: row.price,
            cost: row.cost ?? 0,
            description: row.description,
            categoryId: row.categoryName?.trim()
              ? catByName.get(row.categoryName.trim())
              : undefined,
          },
          select: { id: true },
        });
        if (
          dto.branchId &&
          (row.openingStock ?? 0) > 0 &&
          this.inventoryDomain
        ) {
          await this.inventoryDomain.createBalance(
            tx,
            {
              branchId: dto.branchId,
              productId: product.id,
              quantity: row.openingStock!,
            },
            actorId,
          );
        }
        count++;
      }
      return count;
    });

    return {
      dryRun: false,
      validCount,
      errorCount: 0,
      createdCount,
      errors: [],
    };
  }
}
