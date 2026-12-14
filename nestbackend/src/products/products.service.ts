import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { recordCatalogArchiveActivity } from '../activity/record-activity';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import {
  PaginationQueryDto,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import { InventoryDomainService } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductDto } from './dto/create-product.dto';
import { ImportProductsDto } from './dto/import-products.dto';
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

  findAll(query?: PaginationQueryDto) {
    const where: Record<string, unknown> = {};

    if (query?.storeId) {
      where.storeId = query.storeId;
    }

    if (query?.search?.trim()) {
      const search = query.search.trim();
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { sku: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }

    return this.prisma.product.findMany({
      where,
      take: query?.limit,
      skip: resolvePaginationSkip(query),
      orderBy: { createdAt: 'desc' },
      include: { store: true, category: true },
    });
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

  uploadImage(id: string, dataUrl: string) {
    const trimmed = dataUrl.trim();
    const isHttps =
      /^https:\/\/[^\s]+$/i.test(trimmed) && trimmed.length <= 2048;
    const dataMatch =
      /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
    if (!isHttps && !dataMatch) {
      throw new BadRequestException(
        'Product image must be an https:// URL or base64 PNG/JPEG/WebP data URL',
      );
    }
    if (dataMatch) {
      const approxBytes = Math.floor((dataMatch[2].length * 3) / 4);
      if (approxBytes > 2 * 1024 * 1024) {
        throw new BadRequestException('Product image must not exceed 2 MB');
      }
    }
    return this.prisma.product.update({
      where: { id, archivedAt: null },
      data: { imageUrl: trimmed },
    });
  }

  priceHistory(id: string) {
    return this.prisma.productPriceHistory.findMany({
      where: { productId: id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: { actor: { select: PUBLIC_USER_SELECT } },
    });
  }

  async update(id: string, dto: UpdateProductDto, actorId?: string) {
    const { bundleComponents, ...data } = dto;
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
            reason: 'Manual catalog update',
            actorId: actorId ?? null,
          },
        });
      }
    }
    return updated;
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
