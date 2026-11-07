import { Injectable } from '@nestjs/common';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateInventoryStockDto } from './dto/create-inventory-stock.dto';
import { UpdateInventoryStockDto } from './dto/update-inventory-stock.dto';

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateInventoryStockDto) {
    return this.prisma.inventoryStock.create({ data: dto });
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

    const skip =
      query?.offset !== undefined
        ? query.offset
        : query?.page && query?.limit
          ? (query.page - 1) * query.limit
          : undefined;

    return this.prisma.inventoryStock.findMany({
      where,
      take: query?.limit,
      skip,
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

  update(id: string, dto: UpdateInventoryStockDto) {
    return this.prisma.inventoryStock.update({ where: { id }, data: dto });
  }

  remove(id: string) {
    return this.prisma.inventoryStock.delete({ where: { id } });
  }
}
