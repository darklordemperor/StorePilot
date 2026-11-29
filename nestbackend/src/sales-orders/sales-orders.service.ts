import { BadRequestException, Injectable } from '@nestjs/common';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { SalesOrderStatus } from '../generated/prisma/enums';
import { InventoryDomainService } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import { StatisticsService } from '../statistics/statistics.service';
import { CreateSalesOrderDto } from './dto/create-sales-order.dto';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto';
import { lockSalesOrder } from './lock-sales-order';

@Injectable()
export class SalesOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryDomainService: InventoryDomainService,
    private readonly statisticsService: StatisticsService,
  ) {}

  create(dto: CreateSalesOrderDto, userId: string) {
    if (!dto.items?.length) {
      throw new BadRequestException('Sales order requires at least one item');
    }

    for (const item of dto.items) {
      if (!item.quantity || item.quantity <= 0) {
        throw new BadRequestException(
          'Item quantity must be greater than zero',
        );
      }
    }

    return this.prisma.$transaction(async (tx) => {
      // 1. Validate branch exists and belongs to the store
      const branch = await tx.branch.findUnique({
        where: { id: dto.branchId },
      });
      if (!branch) {
        throw new BadRequestException('Branch not found');
      }
      if (branch.archivedAt) {
        throw new BadRequestException(
          'Archived branches cannot accept new orders',
        );
      }
      if (branch.storeId !== dto.storeId) {
        throw new BadRequestException(
          'Branch does not belong to specified store',
        );
      }

      // 2. Validate customer belongs to the store if specified
      if (dto.customerId) {
        const customer = await tx.customer.findUnique({
          where: { id: dto.customerId },
        });
        if (!customer) {
          throw new BadRequestException('Customer not found');
        }
        if (customer.storeId !== dto.storeId) {
          throw new BadRequestException(
            'Customer does not belong to specified store',
          );
        }
      }

      // 3. Deduplicate product IDs and validate tenant ownership + active status
      const uniqueProductIds = Array.from(
        new Set(dto.items.map((item) => item.productId)),
      );
      const products = await tx.product.findMany({
        where: { id: { in: uniqueProductIds } },
      });

      if (products.length !== uniqueProductIds.length) {
        throw new BadRequestException('One or more products were not found');
      }

      for (const product of products) {
        if (product.storeId !== dto.storeId) {
          throw new BadRequestException(
            `Product ${product.name} does not belong to store ${dto.storeId}`,
          );
        }
        if (!product.isActive || product.archivedAt) {
          throw new BadRequestException(`Product ${product.name} is inactive`);
        }
      }

      const productById = new Map(
        products.map((product) => [product.id, product]),
      );

      // 4. Calculate item line totals and totalAmount with rounding
      const items = dto.items.map((item) => {
        const product = productById.get(item.productId)!;
        const unitPrice = item.unitPrice ?? Number(product.price);
        const lineTotal = Math.round(unitPrice * item.quantity * 100) / 100;

        return {
          productId: item.productId,
          quantity: item.quantity,
          unitPrice,
          lineTotal,
        };
      });

      const totalAmount =
        Math.round(
          items.reduce((total, item) => total + item.lineTotal, 0) * 100,
        ) / 100;

      const status = dto.status ?? SalesOrderStatus.COMPLETED;

      // 5. Create sales order record
      const salesOrder = await tx.salesOrder.create({
        data: {
          orderNumber: dto.orderNumber,
          status,
          totalAmount,
          storeId: dto.storeId,
          branchId: dto.branchId,
          customerId: dto.customerId,
          userId,
          items: { create: items },
        },
        include: {
          items: { include: { product: true } },
          customer: true,
          branch: true,
          user: { select: PUBLIC_USER_SELECT },
        },
      });

      // 6. If COMPLETED, deduct stock via inventory domain service & sync metrics
      if (status === SalesOrderStatus.COMPLETED) {
        await this.inventoryDomainService.deductStockBatch(
          tx,
          items,
          dto.branchId,
          salesOrder.id,
          userId,
          `Sales order ${dto.orderNumber}`,
        );

        const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);
        await this.statisticsService.syncMetrics(tx, {
          revenue: totalAmount,
          orderCount: 1,
          unitsSold: totalUnits,
          productBuyCount: totalUnits,
          customerCount: dto.customerId ? 1 : 0,
        });
      }

      return salesOrder;
    });
  }

  findAll(query?: PaginationQueryDto) {
    const where: Record<string, unknown> = {};

    if (query?.storeId) {
      where.storeId = query.storeId;
    }

    if (query?.branchId) {
      where.branchId = query.branchId;
    }

    if (query?.search?.trim()) {
      const search = query.search.trim();
      where.OR = [
        { orderNumber: { contains: search, mode: 'insensitive' } },
        { customer: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const skip =
      query?.offset !== undefined
        ? query.offset
        : query?.page && query?.limit
          ? (query.page - 1) * query.limit
          : undefined;

    return this.prisma.salesOrder.findMany({
      where,
      take: query?.limit,
      skip,
      orderBy: { createdAt: 'desc' },
      include: {
        items: { include: { product: true } },
        customer: true,
        branch: true,
        user: { select: PUBLIC_USER_SELECT },
      },
    });
  }

  findOne(id: string) {
    return this.prisma.salesOrder.findUniqueOrThrow({
      where: { id },
      include: {
        items: { include: { product: true } },
        customer: true,
        branch: true,
        user: { select: PUBLIC_USER_SELECT },
        stockMovements: true,
      },
    });
  }

  update(id: string, dto: UpdateSalesOrderDto, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockSalesOrder(tx, id);
      const existing = await tx.salesOrder.findUniqueOrThrow({
        where: { id },
        include: {
          items: { include: { product: true } },
          customer: true,
          branch: true,
          user: { select: PUBLIC_USER_SELECT },
        },
      });

      if (dto.status && dto.status !== existing.status) {
        // Enforce valid state transitions
        if (
          existing.status === SalesOrderStatus.DRAFT &&
          dto.status === SalesOrderStatus.COMPLETED
        ) {
          // Deduct stock in batch
          await this.inventoryDomainService.deductStockBatch(
            tx,
            existing.items,
            existing.branchId,
            existing.id,
            actorId,
            `Approved sales order ${existing.orderNumber}`,
          );

          const totalUnits = existing.items.reduce(
            (sum, item) => sum + item.quantity,
            0,
          );
          await this.statisticsService.syncMetrics(tx, {
            revenue: Number(existing.totalAmount),
            orderCount: 1,
            unitsSold: totalUnits,
            productBuyCount: totalUnits,
            customerCount: existing.customerId ? 1 : 0,
          });
        } else if (
          existing.status === SalesOrderStatus.COMPLETED &&
          (dto.status === SalesOrderStatus.CANCELLED ||
            dto.status === SalesOrderStatus.REFUNDED)
        ) {
          // Restore stock in batch
          await this.inventoryDomainService.restoreStockBatch(
            tx,
            existing.items,
            existing.branchId,
            existing.id,
            actorId,
            `${dto.status} sales order ${existing.orderNumber}`,
          );

          const totalUnits = existing.items.reduce(
            (sum, item) => sum + item.quantity,
            0,
          );
          await this.statisticsService.syncMetrics(tx, {
            revenue: -Number(existing.totalAmount),
            orderCount: -1,
            unitsSold: -totalUnits,
            productReturnCount: totalUnits,
          });
        } else if (
          existing.status === SalesOrderStatus.DRAFT &&
          dto.status === SalesOrderStatus.CANCELLED
        ) {
          // Draft to cancelled has no stock impact
        } else {
          throw new BadRequestException(
            `Invalid status transition from ${existing.status} to ${dto.status}`,
          );
        }
      }

      return tx.salesOrder.update({
        where: { id },
        data: dto,
        include: {
          items: { include: { product: true } },
          customer: true,
          branch: true,
          user: { select: PUBLIC_USER_SELECT },
        },
      });
    });
  }

  remove(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockSalesOrder(tx, id);
      const existing = await tx.salesOrder.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });

      if (existing.status === SalesOrderStatus.COMPLETED) {
        await this.inventoryDomainService.restoreStockBatch(
          tx,
          existing.items,
          existing.branchId,
          existing.id,
          actorId,
          `Deleted sales order ${existing.orderNumber}`,
        );

        const totalUnits = existing.items.reduce(
          (sum, item) => sum + item.quantity,
          0,
        );
        await this.statisticsService.syncMetrics(tx, {
          revenue: -Number(existing.totalAmount),
          orderCount: -1,
          unitsSold: -totalUnits,
          productReturnCount: totalUnits,
        });
      }

      return tx.salesOrder.delete({
        where: { id },
        include: {
          items: true,
          customer: true,
          branch: true,
          user: { select: PUBLIC_USER_SELECT },
        },
      });
    });
  }
}
