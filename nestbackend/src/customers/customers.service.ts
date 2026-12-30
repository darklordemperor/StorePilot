import { mutation } from '../common/mutation-receipt';
import { BadRequestException, Injectable } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { recordLoyaltyPointsActivity } from '../activity/record-activity';
import {
  PaginationQueryDto,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import type { Prisma } from '../generated/prisma/client';
import { PointEntryType, SalesOrderStatus } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { findCustomerDirectory } from './customer-directory';
import { AdjustCustomerPointsDto } from './dto/adjust-customer-points.dto';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { ImportCustomersDto } from './dto/import-customers.dto';
import {
  CreateCustomerSegmentDto,
  CustomerDirectoryQueryDto,
  CustomerSegmentRulesDto,
} from './dto/customer-segment.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { lockCustomerPoints } from './lock-customer-points';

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

    return this.prisma.customer.findMany({
      where,
      take: query?.limit ?? 50,
      skip: resolvePaginationSkip({ ...query, limit: query?.limit ?? 50 }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(query?.cursor ? { cursor: { id: query.cursor } } : {}),
      omit: { marketingOptIn: true, consentAt: true },
      include: { store: { select: { id: true, name: true, code: true } } },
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

  async points(customerId: string) {
    const [customer, agg, entries] = await Promise.all([
      this.prisma.customer.findUniqueOrThrow({
        where: { id: customerId },
        select: { id: true, name: true, storeId: true },
      }),
      this.prisma.customerPointEntry.aggregate({
        where: { customerId },
        _sum: { points: true },
      }),
      this.prisma.customerPointEntry.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);

    return {
      customerId: customer.id,
      customerName: customer.name,
      balance: agg._sum.points ?? 0,
      entries,
    };
  }

  async adjustPoints(
    customerId: string,
    dto: AdjustCustomerPointsDto,
    actorId?: string,
  ) {
    if (dto.points === 0) {
      throw new BadRequestException('Point adjustment must be non-zero');
    }
    return mutation(this.prisma, async (tx) => {
      const customer = await tx.customer.findUniqueOrThrow({
        where: { id: customerId },
        select: { id: true, name: true, storeId: true },
      });
      if (dto.points < 0) {
        await lockCustomerPoints(tx, customerId);
        const agg = await tx.customerPointEntry.aggregate({
          where: { customerId },
          _sum: { points: true },
        });
        const balance = agg._sum.points ?? 0;
        if (balance + dto.points < 0) {
          throw new BadRequestException(
            `Cannot reduce points below zero (current balance: ${balance})`,
          );
        }
      }
      const note = dto.note?.trim() || 'Manual adjustment';
      const entry = await tx.customerPointEntry.create({
        data: {
          customerId,
          type: PointEntryType.ADJUSTMENT,
          points: dto.points,
          note,
        },
      });
      await recordLoyaltyPointsActivity(tx, actorId ?? null, {
        customerId: customer.id,
        customerName: customer.name,
        storeId: customer.storeId,
        points: dto.points,
        note,
      });
      return entry;
    });
  }

  async importCustomers(dto: ImportCustomersDto) {
    const errors: Array<{ row: number; name: string; message: string }> = [];
    const validRows: Array<{
      storeId: string;
      name: string;
      email: string | null;
      phone: string | null;
      address: string | null;
    }> = [];

    dto.rows.forEach((row, index) => {
      const name = row.name.trim();
      if (!name) {
        errors.push({
          row: index + 1,
          name: row.name,
          message: 'Customer name is required',
        });
        return;
      }
      validRows.push({
        storeId: dto.storeId,
        name,
        email: row.email?.trim() || null,
        phone: row.phone?.trim() || null,
        address: row.address?.trim() || null,
      });
    });

    if (dto.dryRun || !validRows.length) {
      return {
        dryRun: Boolean(dto.dryRun),
        validCount: validRows.length,
        errorCount: errors.length,
        createdCount: 0,
        errors,
      };
    }

    const result = await this.prisma.customer.createMany({ data: validRows });
    return {
      dryRun: false,
      validCount: validRows.length,
      errorCount: errors.length,
      createdCount: result.count,
      errors,
    };
  }
}
