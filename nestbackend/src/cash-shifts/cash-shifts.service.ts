import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { recordCashShiftActivity } from '../activity/record-activity';
import type { CurrentUser } from '../auth/current-user.decorator';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import {
  resolveCursorOption,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import {
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import {
  CashShiftMovementType,
  CashShiftStatus,
  PaymentMethod,
  SalesOrderStatus,
} from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import {
  AddCashShiftMovementDto,
  CashShiftQueryDto,
  CloseCashShiftDto,
  OpenCashShiftDto,
} from './dto/cash-shift.dto';

const shiftInclude = {
  branch: { select: { id: true, name: true, storeId: true } },
  openedBy: { select: PUBLIC_USER_SELECT },
  closedBy: { select: PUBLIC_USER_SELECT },
  movements: {
    orderBy: { createdAt: 'asc' as const },
    include: { user: { select: PUBLIC_USER_SELECT } },
  },
} as const;

@Injectable()
export class CashShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly webhooksService?: WebhooksService,
    @Optional() private readonly eventsService?: EventsService,
  ) {}

  async findAll(query: CashShiftQueryDto, user?: CurrentUser) {
    const storeId = resolveTenantStoreId(user, query.storeId);
    const take = query.limit ?? 50;
    const skip = resolvePaginationSkip(query);
    const cursor = resolveCursorOption(query);

    return this.prisma.cashShift.findMany({
      where: {
        status: query.status,
        branchId: query.branchId,
        branch: storeId ? { storeId } : undefined,
      },
      include: shiftInclude,
      orderBy: [{ openedAt: 'desc' }, { id: 'desc' }],
      cursor,
      skip,
      take,
    });
  }

  async open(dto: OpenCashShiftDto, user: CurrentUser) {
    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findUnique({
        where: { id: dto.branchId },
        select: { id: true, name: true, storeId: true, archivedAt: true },
      });
      if (!branch || branch.archivedAt) {
        throw new NotFoundException('Active branch not found');
      }
      assertStoreAccess(user, branch.storeId);

      const existingOpen = await tx.cashShift.findFirst({
        where: { branchId: branch.id, status: CashShiftStatus.OPEN },
        select: { id: true },
      });
      if (existingOpen) {
        throw new ConflictException(
          'This branch already has an open cash shift',
        );
      }

      const openingFloat = new Decimal(dto.openingFloat).toDecimalPlaces(2);
      const shift = await tx.cashShift.create({
        data: {
          branchId: branch.id,
          openedById: user.userId,
          openingFloat,
          note: dto.note?.trim() || null,
        },
        include: shiftInclude,
      });

      await recordCashShiftActivity(tx, 'CASH_SHIFT_OPENED', user.userId, {
        id: shift.id,
        branchId: branch.id,
        branchName: branch.name,
        amount: openingFloat,
        note: shift.note,
      });

      return shift;
    });
  }

  async close(id: string, dto: CloseCashShiftDto, user: CurrentUser) {
    return this.prisma
      .$transaction(async (tx) => {
        const shift = await tx.cashShift.findUnique({
          where: { id },
          include: {
            branch: { select: { id: true, name: true, storeId: true } },
            movements: true,
          },
        });
        if (!shift) {
          throw new NotFoundException(`Cash shift ${id} not found`);
        }
        assertStoreAccess(user, shift.branch.storeId);

        if (shift.status !== CashShiftStatus.OPEN) {
          throw new BadRequestException('Cash shift is already closed');
        }

        const closedAt = new Date();
        const cashOrders = await tx.salesOrder.findMany({
          where: {
            branchId: shift.branchId,
            OR: [
              { paymentMethod: PaymentMethod.CASH },
              { payments: { some: { method: PaymentMethod.CASH } } },
            ],
            status: {
              in: [SalesOrderStatus.COMPLETED, SalesOrderStatus.REFUNDED],
            },
            createdAt: { gte: shift.openedAt, lte: closedAt },
          },
          select: {
            totalAmount: true,
            refundedAmount: true,
            payments: { select: { method: true, amount: true } },
          },
        });

        let netCashSales = new Decimal(0);
        for (const order of cashOrders) {
          const cashPortion = order.payments?.length
            ? order.payments
                .filter((p) => p.method === PaymentMethod.CASH)
                .reduce(
                  (sum, p) => sum.add(new Decimal(p.amount)),
                  new Decimal(0),
                )
            : new Decimal(order.totalAmount);
          const refund = new Decimal(order.refundedAmount);
          const cashRefund = refund.greaterThan(cashPortion)
            ? cashPortion
            : refund;
          netCashSales = netCashSales.add(cashPortion).sub(cashRefund);
        }

        let netDrawerMovements = new Decimal(0);
        for (const mv of shift.movements ?? []) {
          const amt = new Decimal(mv.amount);
          netDrawerMovements =
            mv.type === CashShiftMovementType.CASH_IN
              ? netDrawerMovements.add(amt)
              : netDrawerMovements.sub(amt);
        }

        const expectedCash = new Decimal(shift.openingFloat)
          .add(netCashSales)
          .add(netDrawerMovements)
          .toDecimalPlaces(2);
        const countedCash = new Decimal(dto.countedCash).toDecimalPlaces(2);
        const variance = countedCash.sub(expectedCash).toDecimalPlaces(2);

        const updated = await tx.cashShift.update({
          where: { id: shift.id },
          data: {
            status: CashShiftStatus.CLOSED,
            closedById: user.userId,
            closedAt,
            expectedCash,
            countedCash,
            variance,
            note: dto.note?.trim() || shift.note,
          },
          include: shiftInclude,
        });

        await recordCashShiftActivity(tx, 'CASH_SHIFT_CLOSED', user.userId, {
          id: shift.id,
          branchId: shift.branchId,
          branchName: shift.branch.name,
          amount: variance,
          note: `Expected ${expectedCash.toFixed(2)}, Counted ${countedCash.toFixed(2)}, Variance ${variance.toFixed(2)}`,
        });

        await this.webhooksService?.dispatch(
          updated.branch.storeId,
          'CASH_SHIFT_CLOSED',
          {
            shiftId: updated.id,
            branchId: updated.branchId,
            expectedCash: updated.expectedCash,
            countedCash: updated.countedCash,
            variance: updated.variance,
          },
          tx,
        );

        return updated;
      })
      .then((updated) => {
        this.eventsService?.emit(updated.branch.storeId, 'CASH_SHIFT_CLOSED', {
          shiftId: updated.id,
          branchId: updated.branchId,
          variance: updated.variance,
        });
        return updated;
      });
  }

  async addMovement(
    id: string,
    dto: AddCashShiftMovementDto,
    user: CurrentUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const shift = await tx.cashShift.findUnique({
        where: { id },
        include: { branch: { select: { name: true, storeId: true } } },
      });
      if (!shift) {
        throw new NotFoundException(`Cash shift ${id} not found`);
      }
      assertStoreAccess(user, shift.branch.storeId);
      if (shift.status !== CashShiftStatus.OPEN) {
        throw new BadRequestException(
          'Cannot add movements to a closed cash shift',
        );
      }

      const amount = new Decimal(dto.amount).toDecimalPlaces(2);
      const movement = await tx.cashShiftMovement.create({
        data: {
          cashShiftId: shift.id,
          type: dto.type,
          amount,
          reason: dto.reason?.trim() || null,
          userId: user.userId,
        },
        include: { user: { select: PUBLIC_USER_SELECT } },
      });

      await recordCashShiftActivity(
        tx,
        'CASH_SHIFT_MOVEMENT_RECORDED',
        user.userId,
        {
          id: shift.id,
          branchId: shift.branchId,
          branchName: shift.branch.name ?? shift.branchId,
          amount,
          note: dto.reason?.trim()
            ? `${dto.type}: ${dto.reason.trim()}`
            : dto.type,
        },
      );

      return movement;
    });
  }

  async zReport(id: string, user: CurrentUser) {
    const shift = await this.prisma.cashShift.findUnique({
      where: { id },
      include: shiftInclude,
    });
    if (!shift) {
      throw new NotFoundException(`Cash shift ${id} not found`);
    }
    assertStoreAccess(user, shift.branch.storeId);

    const endTime = shift.closedAt ?? new Date();
    const orders = await this.prisma.salesOrder.findMany({
      where: {
        branchId: shift.branchId,
        status: {
          in: [SalesOrderStatus.COMPLETED, SalesOrderStatus.REFUNDED],
        },
        createdAt: { gte: shift.openedAt, lte: endTime },
      },
      select: {
        paymentMethod: true,
        subtotal: true,
        discountAmount: true,
        taxAmount: true,
        totalAmount: true,
        refundedAmount: true,
        payments: { select: { method: true, amount: true } },
      },
    });

    const byPaymentMethod: Record<PaymentMethod, Decimal> = {
      CASH: new Decimal(0),
      CARD: new Decimal(0),
      QR: new Decimal(0),
      TRANSFER: new Decimal(0),
      GIFT_CARD: new Decimal(0),
    };
    let grossSales = new Decimal(0);
    let totalDiscounts = new Decimal(0);
    let totalTax = new Decimal(0);
    let totalRefunds = new Decimal(0);

    for (const order of orders) {
      const total = new Decimal(order.totalAmount);
      const refund = new Decimal(order.refundedAmount);
      grossSales = grossSales.add(total);
      totalDiscounts = totalDiscounts.add(new Decimal(order.discountAmount));
      totalTax = totalTax.add(new Decimal(order.taxAmount));
      totalRefunds = totalRefunds.add(refund);
      if (order.payments?.length) {
        for (const p of order.payments) {
          byPaymentMethod[p.method] = byPaymentMethod[p.method].add(
            new Decimal(p.amount),
          );
        }
        if (refund.greaterThan(0)) {
          byPaymentMethod[order.paymentMethod] =
            byPaymentMethod[order.paymentMethod].sub(refund);
        }
      } else {
        byPaymentMethod[order.paymentMethod] = byPaymentMethod[
          order.paymentMethod
        ].add(total.sub(refund));
      }
    }

    return {
      shift,
      orderCount: orders.length,
      grossSales: grossSales.toFixed(2),
      totalDiscounts: totalDiscounts.toFixed(2),
      totalTax: totalTax.toFixed(2),
      totalRefunds: totalRefunds.toFixed(2),
      netSales: grossSales.sub(totalRefunds).toFixed(2),
      paymentBreakdown: {
        CASH: byPaymentMethod.CASH.toFixed(2),
        CARD: byPaymentMethod.CARD.toFixed(2),
        QR: byPaymentMethod.QR.toFixed(2),
        TRANSFER: byPaymentMethod.TRANSFER.toFixed(2),
      },
    };
  }
}
