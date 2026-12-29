import { Readable } from 'node:stream';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import {
  resolveStoreTimezone,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import type { Prisma } from '../generated/prisma/client';
import { SalesOrderStatus } from '../generated/prisma/enums';
import {
  resolveCursorOption,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import type { PrismaService } from '../prisma/prisma.service';
import type { SalesOrderQueryDto } from './dto/sales-order-query.dto';
import type { SalesOrderReportQueryDto } from './dto/sales-order-report-query.dto';
import { orderDetailInclude } from './sale-selects';

export class SaleQueries {
  constructor(private readonly prisma: PrismaService) {}

  private orderFilters(query?: SalesOrderQueryDto) {
    const where: Prisma.SalesOrderWhereInput = {};

    if (query?.storeId) {
      where.storeId = query.storeId;
    }

    if (query?.branchId) {
      where.branchId = query.branchId;
    }

    if (query?.status) {
      where.status = query.status;
    }

    if (query?.search?.trim()) {
      const search = query.search.trim();
      where.OR = [
        { orderNumber: { contains: search, mode: 'insensitive' } },
        { customer: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }

    return where;
  }

  findAll(query?: SalesOrderQueryDto) {
    const where = this.orderFilters(query);
    const cursor = resolveCursorOption(query);
    const skip = resolvePaginationSkip({ ...query, limit: query?.limit ?? 50 });

    return this.prisma.salesOrder.findMany({
      where,
      take: query?.limit ?? 50,
      skip,
      ...(cursor ? { cursor } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        items: { include: { product: true } },
        customer: true,
        branch: true,
        user: { select: PUBLIC_USER_SELECT },
      },
    });
  }

  async report(query: SalesOrderReportQueryDto) {
    const timeZone = await resolveStoreTimezone(this.prisma, query.storeId);
    const start = zonedDayStart(query.startDate, timeZone);
    const end = zonedDayStart(query.endDate, timeZone);
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      end < start
    ) {
      throw new BadRequestException('Choose a valid order date range');
    }
    const endExclusive = zonedNextDayStart(query.endDate, timeZone);
    const orders = await this.prisma.salesOrder.findMany({
      where: {
        ...this.orderFilters(query),
        createdAt: { gte: start, lt: endExclusive },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        orderNumber: true,
        createdAt: true,
        status: true,
        subtotal: true,
        discountAmount: true,
        taxAmount: true,
        totalAmount: true,
        refundedAmount: true,
        branch: { select: { name: true } },
        customer: { select: { name: true } },
      },
    });
    return orders.map(
      ({
        orderNumber,
        createdAt,
        status,
        subtotal,
        discountAmount,
        taxAmount,
        totalAmount,
        refundedAmount,
        branch,
        customer,
      }) => ({
        orderNumber,
        createdAt,
        status,
        branchName: branch.name,
        customerName: customer?.name ?? '',
        subtotal: subtotal.toFixed(2),
        discountAmount: discountAmount.toFixed(2),
        taxAmount: taxAmount.toFixed(2),
        totalAmount: totalAmount.toFixed(2),
        refundAmount: (status === SalesOrderStatus.REFUNDED
          ? totalAmount
          : refundedAmount
        ).toFixed(2),
      }),
    );
  }

  async summarize(storeId?: string) {
    const totals = await this.prisma.salesOrder.groupBy({
      by: ['status'],
      where: {
        storeId,
        status: { in: [SalesOrderStatus.COMPLETED, SalesOrderStatus.DRAFT] },
      },
      _count: { _all: true },
      _sum: { totalAmount: true, refundedAmount: true },
    });
    const completed = totals.find(
      ({ status }) => status === SalesOrderStatus.COMPLETED,
    );
    const draft = totals.find(
      ({ status }) => status === SalesOrderStatus.DRAFT,
    );

    return {
      completedTotal: new Decimal(completed?._sum.totalAmount ?? 0)
        .minus(completed?._sum.refundedAmount ?? 0)
        .toString(),
      completedCount: completed?._count._all ?? 0,
      draftCount: draft?._count._all ?? 0,
    };
  }

  findOne(id: string) {
    return this.prisma.salesOrder.findUniqueOrThrow({
      where: { id },
      include: orderDetailInclude,
    });
  }

  async findPublicReceipt(token: string) {
    const cleanToken = token.trim();
    if (!/^[A-Za-z0-9_-]{12,64}$/.test(cleanToken)) {
      throw new NotFoundException('Receipt not found');
    }
    const order = await this.prisma.salesOrder.findUnique({
      where: { receiptToken: cleanToken },
      select: {
        orderNumber: true,
        status: true,
        subtotal: true,
        discountAmount: true,
        taxAmount: true,
        taxInclusive: true,
        totalAmount: true,
        refundedAmount: true,
        paymentMethod: true,
        createdAt: true,
        store: { select: { name: true, currency: true, timezone: true } },
        branch: { select: { name: true, address: true } },
        items: {
          select: {
            quantity: true,
            unitPrice: true,
            lineTotal: true,
            product: { select: { name: true, sku: true } },
          },
        },
      },
    });
    if (!order || order.status === SalesOrderStatus.DRAFT) {
      throw new NotFoundException('Receipt not found');
    }
    return order;
  }

  streamReportCsv(
    query: SalesOrderReportQueryDto,
    includeCustomer = false,
  ): Readable {
    const prisma = this.prisma;
    const escapeCell = (raw: string | number | null | undefined): string => {
      const text = raw === null || raw === undefined ? '' : String(raw);
      const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    async function* generateChunks(): AsyncGenerator<string> {
      const timeZone = await resolveStoreTimezone(prisma, query.storeId);
      const start = zonedDayStart(query.startDate, timeZone);
      const end = zonedNextDayStart(query.endDate, timeZone);
      const search = query.search?.trim();

      const where: Prisma.SalesOrderWhereInput = {
        storeId: query.storeId,
        branchId: query.branchId,
        status: query.status,
        createdAt: { gte: start, lt: end },
        ...(search
          ? {
              OR: [
                { orderNumber: { contains: search, mode: 'insensitive' } },
                ...(includeCustomer
                  ? [
                      {
                        customer: {
                          name: {
                            contains: search,
                            mode: 'insensitive' as const,
                          },
                        },
                      },
                    ]
                  : []),
              ],
            }
          : {}),
      };

      yield '\uFEFF"Order Number","Status","Branch","Customer","Subtotal","Discount","Tax","Total Amount","Refunded Amount","Payment Method","Created At"\n';

      const batchSize = 500;
      let cursorId: string | undefined;

      while (true) {
        const rows = await prisma.salesOrder.findMany({
          where,
          select: {
            id: true,
            orderNumber: true,
            status: true,
            subtotal: true,
            discountAmount: true,
            taxAmount: true,
            totalAmount: true,
            refundedAmount: true,
            paymentMethod: true,
            createdAt: true,
            branch: { select: { name: true } },
            customer: includeCustomer ? { select: { name: true } } : false,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          cursor: cursorId ? { id: cursorId } : undefined,
          skip: cursorId ? 1 : 0,
          take: batchSize,
        });

        if (!rows.length) {
          break;
        }

        const chunk = rows
          .map((row) =>
            [
              escapeCell(row.orderNumber),
              escapeCell(row.status),
              escapeCell(row.branch?.name ?? ''),
              escapeCell(includeCustomer ? (row.customer?.name ?? '') : ''),
              escapeCell(row.subtotal.toString()),
              escapeCell(row.discountAmount.toString()),
              escapeCell(row.taxAmount.toString()),
              escapeCell(row.totalAmount.toString()),
              escapeCell(row.refundedAmount.toString()),
              escapeCell(row.paymentMethod),
              escapeCell(row.createdAt.toISOString()),
            ].join(','),
          )
          .join('\n');

        yield `${chunk}\n`;

        if (rows.length < batchSize) {
          break;
        }
        cursorId = rows[rows.length - 1].id;
      }
    }

    return Readable.from(generateChunks());
  }
}
