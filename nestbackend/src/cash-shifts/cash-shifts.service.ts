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
  assertBranchAccess,
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import {
  CashShiftMovementType,
  CashShiftStatus,
} from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import {
  AddCashShiftMovementDto,
  CashShiftQueryDto,
  CloseCashShiftDto,
  OpenCashShiftDto,
  ReviewCashShiftDto,
} from './dto/cash-shift.dto';
import { joinCashShift, lockCashShift } from './shift-lock';
import {
  calculateShiftTotals,
  shiftOrderSelect,
  shiftOrdersWhere,
  unreviewedVariance,
} from './shift-totals';

const shiftInclude = {
  branch: { select: { id: true, name: true, storeId: true } },
  openedBy: { select: PUBLIC_USER_SELECT },
  closedBy: { select: PUBLIC_USER_SELECT },
  reviewedBy: { select: PUBLIC_USER_SELECT },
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
        AND: query.needsReview ? unreviewedVariance : undefined,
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

      const openedAt = await lockCashShift(tx, branch.id);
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
          openedAt,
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
        const target = await tx.cashShift.findUnique({
          where: { id },
          select: { branchId: true },
        });
        if (!target) {
          throw new NotFoundException(`Cash shift ${id} not found`);
        }
        const closedAt = await lockCashShift(tx, target.branchId);
        const shift = await tx.cashShift.findUniqueOrThrow({
          where: { id },
          include: {
            branch: { select: { id: true, name: true, storeId: true } },
            movements: true,
          },
        });
        assertStoreAccess(user, shift.branch.storeId);

        if (shift.status !== CashShiftStatus.OPEN) {
          throw new BadRequestException('Cash shift is already closed');
        }

        const { byMethod } = calculateShiftTotals(
          await tx.salesOrder.findMany({
            where: shiftOrdersWhere(shift.branchId, shift.openedAt, closedAt),
            select: shiftOrderSelect,
          }),
          shift.openedAt,
          closedAt,
        );

        let netDrawerMovements = new Decimal(0);
        for (const mv of shift.movements ?? []) {
          const amt = new Decimal(mv.amount);
          netDrawerMovements =
            mv.type === CashShiftMovementType.CASH_IN
              ? netDrawerMovements.add(amt)
              : netDrawerMovements.sub(amt);
        }

        const expectedCash = new Decimal(shift.openingFloat)
          .add(byMethod.CASH)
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

  /** Ends the alert for cash that did not match. The first review counts. */
  async review(id: string, dto: ReviewCashShiftDto, user: CurrentUser) {
    const { shift, reviewed } = await this.prisma.$transaction(async (tx) => {
      const target = await tx.cashShift.findUnique({
        where: { id },
        include: { branch: { select: { name: true, storeId: true } } },
      });
      if (!target) {
        throw new NotFoundException(`Cash shift ${id} not found`);
      }
      assertStoreAccess(user, target.branch.storeId);
      assertBranchAccess(user, target.branchId);
      if (target.status !== CashShiftStatus.CLOSED) {
        throw new BadRequestException('Close the cash shift before the review');
      }
      if (!target.variance || new Decimal(target.variance).isZero()) {
        throw new BadRequestException('The cash of this shift matched');
      }

      const reviewNote = dto.note?.trim() || null;
      const { count } = await tx.cashShift.updateMany({
        where: { id, reviewedAt: null },
        data: {
          reviewedAt: new Date(),
          reviewedById: user.userId,
          reviewNote,
        },
      });
      if (count) {
        await recordCashShiftActivity(tx, 'CASH_SHIFT_REVIEWED', user.userId, {
          id,
          branchId: target.branchId,
          branchName: target.branch.name,
          amount: target.variance,
          note: reviewNote,
        });
      }
      return {
        shift: await tx.cashShift.findUniqueOrThrow({
          where: { id },
          include: shiftInclude,
        }),
        reviewed: count > 0,
      };
    });
    if (reviewed) {
      this.eventsService?.emit(shift.branch.storeId, 'CASH_SHIFT_REVIEWED', {
        shiftId: id,
        branchId: shift.branchId,
      });
    }
    return shift;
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
      await joinCashShift(tx, shift.branchId);
      const { status } = await tx.cashShift.findUniqueOrThrow({
        where: { id },
        select: { status: true },
      });
      if (status !== CashShiftStatus.OPEN) {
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
    const totals = calculateShiftTotals(
      await this.prisma.salesOrder.findMany({
        where: shiftOrdersWhere(shift.branchId, shift.openedAt, endTime),
        select: shiftOrderSelect,
      }),
      shift.openedAt,
      endTime,
    );

    return {
      shift,
      orderCount: totals.orderCount,
      grossSales: totals.grossSales.toFixed(2),
      totalDiscounts: totals.totalDiscounts.toFixed(2),
      totalTax: totals.totalTax.toFixed(2),
      totalRefunds: totals.totalRefunds.toFixed(2),
      netSales: totals.grossSales.sub(totals.totalRefunds).toFixed(2),
      paymentBreakdown: {
        CASH: totals.byMethod.CASH.toFixed(2),
        CARD: totals.byMethod.CARD.toFixed(2),
        QR: totals.byMethod.QR.toFixed(2),
        TRANSFER: totals.byMethod.TRANSFER.toFixed(2),
        GIFT_CARD: totals.byMethod.GIFT_CARD.toFixed(2),
      },
    };
  }
}
