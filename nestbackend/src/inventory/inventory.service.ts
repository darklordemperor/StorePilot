import { Injectable } from '@nestjs/common';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateInventoryStockDto } from './dto/create-inventory-stock.dto';
import { UpdateInventoryStockDto } from './dto/update-inventory-stock.dto';
import { InventoryDomainService } from './inventory-domain.service';

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryDomainService: InventoryDomainService,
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

  update(id: string, dto: UpdateInventoryStockDto, userId: string) {
    const { quantity } = dto;
    if (quantity == null) {
      return this.prisma.inventoryStock.findUniqueOrThrow({ where: { id } });
    }
    return this.prisma.$transaction((tx) =>
      this.inventoryDomainService.updateBalance(tx, id, quantity, userId),
    );
  }

  remove(id: string, userId: string) {
    return this.prisma.$transaction((tx) =>
      this.inventoryDomainService.removeBalance(tx, id, userId),
    );
  }
}
