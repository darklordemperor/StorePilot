import { ConflictException, Injectable } from '@nestjs/common';
import { recordCatalogArchiveActivity } from '../activity/record-activity';
import {
  PaginationQueryDto,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSupplierDto, UpdateSupplierDto } from './dto/supplier.dto';

@Injectable()
export class SuppliersService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(query: PaginationQueryDto) {
    const search = query.search?.trim();
    return this.prisma.supplier.findMany({
      where: {
        storeId: query.storeId,
        store: query.branchId
          ? { branches: { some: { id: query.branchId } } }
          : undefined,
        name: search ? { contains: search, mode: 'insensitive' } : undefined,
      },
      take: query.limit,
      skip: resolvePaginationSkip(query),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  async create(dto: CreateSupplierDto) {
    await this.prisma.store.findUniqueOrThrow({
      where: { id: dto.storeId },
      select: { id: true },
    });
    return this.prisma.supplier.create({ data: dto });
  }

  update(id: string, dto: UpdateSupplierDto) {
    return this.prisma.supplier.update({
      where: { id, archivedAt: null },
      data: dto,
    });
  }

  remove(id: string, actorId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const archived = await tx.supplier.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (archived.count) {
        const outstanding = await tx.purchaseOrder.findFirst({
          where: {
            supplierId: id,
            status: {
              in: [
                PurchaseOrderStatus.ORDERED,
                PurchaseOrderStatus.PARTIALLY_RECEIVED,
              ],
            },
          },
          select: { id: true },
        });
        if (outstanding) {
          throw new ConflictException(
            'Receive or cancel outstanding purchase orders before archiving this supplier',
          );
        }
      }
      const supplier = await tx.supplier.findUniqueOrThrow({ where: { id } });
      if (archived.count) {
        await recordCatalogArchiveActivity(
          tx,
          'SUPPLIER_ARCHIVED',
          actorId ?? null,
          {
            id: supplier.id,
            label: supplier.name,
            storeId: supplier.storeId,
          },
        );
      }
      return supplier;
    });
  }

  restore(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const restored = await tx.supplier.updateMany({
        where: { id, archivedAt: { not: null } },
        data: { archivedAt: null },
      });
      const supplier = await tx.supplier.findUniqueOrThrow({ where: { id } });
      if (restored.count) {
        await recordCatalogArchiveActivity(tx, 'SUPPLIER_RESTORED', actorId, {
          id: supplier.id,
          label: supplier.name,
          storeId: supplier.storeId,
        });
      }
      return supplier;
    });
  }
}
