import { BadRequestException, Injectable } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import type { Prisma } from '../generated/prisma/client';
import { SalesOrderStatus } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { findCustomerDirectory } from './customer-directory';
import { CreateCustomerDto } from './dto/create-customer.dto';
import {
  CreateCustomerSegmentDto,
  CustomerDirectoryQueryDto,
  CustomerSegmentRulesDto,
} from './dto/customer-segment.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateCustomerDto) {
    return this.prisma.customer.create({ data: dto });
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
        { email: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search, mode: 'insensitive' } },
      ];
    }

    const skip =
      query?.offset !== undefined
        ? query.offset
        : query?.page && query?.limit
          ? (query.page - 1) * query.limit
          : undefined;

    return this.prisma.customer.findMany({
      where,
      take: query?.limit,
      skip,
      orderBy: { createdAt: 'desc' },
      include: { store: true },
    });
  }

  findOne(id: string) {
    return this.prisma.customer.findUniqueOrThrow({
      where: { id },
      include: { store: true, salesOrders: true },
    });
  }

  async directory(query: CustomerDirectoryQueryDto) {
    const segment = query.segmentId
      ? await this.prisma.customerSegment.findUniqueOrThrow({
          where: { id: query.segmentId },
        })
      : undefined;
    if (query.storeId && segment && query.storeId !== segment.storeId) {
      throw new BadRequestException('The segment belongs to a different store');
    }
    return findCustomerDirectory(this.prisma, query, segment);
  }

  purchases(customerId: string, query: PaginationQueryDto) {
    const limit = query.limit ?? 20;
    const skip = query.offset ?? ((query.page ?? 1) - 1) * limit;
    const search = query.search?.trim();
    const where: Prisma.SalesOrderWhereInput = {
      customerId,
      status: { in: [SalesOrderStatus.COMPLETED, SalesOrderStatus.REFUNDED] },
      branchId: query.branchId,
      storeId: query.storeId,
      orderNumber: search
        ? { contains: search, mode: 'insensitive' }
        : undefined,
    };

    return this.prisma.$transaction(
      async (tx) => {
        const customer = await tx.customer.findUniqueOrThrow({
          where: { id: customerId },
          select: { id: true, name: true, store: { select: { name: true } } },
        });
        const totals = await tx.salesOrder.groupBy({
          by: ['status'],
          where,
          _count: { _all: true },
          _sum: { totalAmount: true, refundedAmount: true },
        });
        const completed = totals.find(
          ({ status }) => status === SalesOrderStatus.COMPLETED,
        );
        const orders = await tx.salesOrder.findMany({
          where,
          take: limit,
          skip,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            orderNumber: true,
            status: true,
            createdAt: true,
            totalAmount: true,
            refundedAmount: true,
            branch: { select: { name: true } },
            items: {
              select: {
                id: true,
                quantity: true,
                refundedQuantity: true,
                product: { select: { name: true, sku: true } },
              },
            },
          },
        });
        return {
          customer,
          total: totals.reduce((sum, group) => sum + group._count._all, 0),
          purchases: completed?._count._all ?? 0,
          netSpend: new Decimal(completed?._sum.totalAmount ?? 0)
            .minus(completed?._sum.refundedAmount ?? 0)
            .toFixed(2),
          items: orders.map(({ totalAmount, refundedAmount, ...order }) => ({
            ...order,
            totalAmount: totalAmount.toFixed(2),
            refundedAmount: (order.status === SalesOrderStatus.REFUNDED
              ? totalAmount
              : refundedAmount
            ).toFixed(2),
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  segments(query: PaginationQueryDto) {
    const search = query.search?.trim();
    return this.prisma.customerSegment.findMany({
      where: {
        storeId: query.storeId,
        name: search ? { contains: search, mode: 'insensitive' } : undefined,
      },
      take: query.limit,
      skip:
        query.offset ??
        (query.page && query.limit
          ? (query.page - 1) * query.limit
          : undefined),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: { store: { select: { name: true } } },
    });
  }

  async createSegment(dto: CreateCustomerSegmentDto) {
    await this.prisma.store.findUniqueOrThrow({
      where: { id: dto.storeId },
      select: { id: true },
    });
    return this.prisma.customerSegment.create({ data: dto });
  }

  replaceSegment(id: string, dto: CustomerSegmentRulesDto) {
    return this.prisma.customerSegment.update({ where: { id }, data: dto });
  }

  removeSegment(id: string) {
    return this.prisma.customerSegment.delete({ where: { id } });
  }

  update(id: string, dto: UpdateCustomerDto) {
    return this.prisma.customer.update({ where: { id }, data: dto });
  }

  remove(id: string) {
    return this.prisma.customer.delete({ where: { id } });
  }
}
