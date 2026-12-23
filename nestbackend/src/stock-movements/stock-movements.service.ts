import { BadRequestException, Injectable } from '@nestjs/common';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import {
  PaginationQueryDto,
  resolveCursorOption,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import { InventoryDomainService } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateStockMovementDto } from './dto/create-stock-movement.dto';
import { StockLossesQueryDto } from './dto/stock-losses-query.dto';
import { UpdateStockMovementDto } from './dto/update-stock-movement.dto';
import { findStockLosses } from './stock-losses';

@Injectable()
export class StockMovementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryDomainService: InventoryDomainService,
  ) {}

  create(dto: CreateStockMovementDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      return this.inventoryDomainService.recordMovement(tx, {
        type: dto.type,
        quantity: dto.quantity,
        productId: dto.productId,
        branchId: dto.branchId,
        userId,
        note: dto.note,
        reason: dto.reason,
        supplierId: dto.supplierId,
      });
    });
  }

  findLosses(query: StockLossesQueryDto) {
    return findStockLosses(this.prisma, query);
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
      where.OR = [
        { note: { contains: search, mode: 'insensitive' } },
        { purchaseReceiptId: { contains: search, mode: 'insensitive' } },
        { stockCountId: { contains: search, mode: 'insensitive' } },
        { salesRefundId: { contains: search, mode: 'insensitive' } },
        { product: { name: { contains: search, mode: 'insensitive' } } },
        { product: { sku: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const cursor = resolveCursorOption(query);

    return this.prisma.stockMovement.findMany({
      where,
      take: query?.limit,
      skip: resolvePaginationSkip(query),
      ...(cursor ? { cursor } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        product: true,
        branch: true,
        user: { select: PUBLIC_USER_SELECT },
        salesOrder: true,
        supplier: { select: { id: true, name: true } },
      },
    });
  }

  findOne(id: string) {
    return this.prisma.stockMovement.findUniqueOrThrow({
      where: { id },
      include: {
        product: true,
        branch: true,
        user: { select: PUBLIC_USER_SELECT },
        salesOrder: true,
        supplier: { select: { id: true, name: true } },
      },
    });
  }

  update(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _id?: string,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _dto?: UpdateStockMovementDto,
  ) {
    throw new BadRequestException(
      'Stock movements are immutable audit records and cannot be modified',
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  remove(_id?: string) {
    throw new BadRequestException(
      'Stock movements are immutable audit records and cannot be deleted',
    );
  }
}
