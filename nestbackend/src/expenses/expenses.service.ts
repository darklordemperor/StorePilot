import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { recordExpenseActivity } from '../activity/record-activity';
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
  resolveStoreTimezone,
  zonedDayStart,
  zonedNextDayStart,
} from '../common/timezone';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateExpenseDto,
  ExpenseQueryDto,
  UpdateExpenseDto,
} from './dto/expense.dto';

const expenseInclude = {
  branch: { select: { id: true, name: true } },
  recordedBy: { select: PUBLIC_USER_SELECT },
} as const;

@Injectable()
export class ExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: ExpenseQueryDto, user?: CurrentUser) {
    const storeId = resolveTenantStoreId(user, query.storeId);
    const take = query.limit ?? 50;
    const skip = resolvePaginationSkip(query);
    const cursor = resolveCursorOption(query);
    const timeZone =
      query.startDate || query.endDate
        ? await resolveStoreTimezone(this.prisma, storeId)
        : undefined;
    return this.prisma.expense.findMany({
      where: {
        storeId,
        branchId: query.branchId,
        category: query.category,
        incurredAt:
          query.startDate || query.endDate
            ? {
                gte: query.startDate
                  ? zonedDayStart(query.startDate, timeZone)
                  : undefined,
                lt: query.endDate
                  ? zonedNextDayStart(query.endDate, timeZone)
                  : undefined,
              }
            : undefined,
      },
      include: expenseInclude,
      orderBy: [{ incurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      cursor,
      skip,
      take,
    });
  }

  async create(dto: CreateExpenseDto, user?: CurrentUser) {
    assertStoreAccess(user, dto.storeId);
    const description = dto.description.trim();
    if (!description) {
      throw new BadRequestException('Expense description is required');
    }
    await this.requireBranchOfStore(dto.branchId, dto.storeId);
    const amount = new Decimal(dto.amount).toDecimalPlaces(2);
    const created = await this.prisma.expense.create({
      data: {
        storeId: dto.storeId,
        branchId: dto.branchId ?? null,
        category: dto.category,
        amount,
        description,
        incurredAt: dto.incurredAt ? new Date(dto.incurredAt) : new Date(),
        recordedById: user?.userId ?? null,
      },
      include: expenseInclude,
    });
    await recordExpenseActivity(
      this.prisma,
      'EXPENSE_CREATED',
      user?.userId ?? null,
      {
        id: created.id,
        description,
        storeId: dto.storeId,
        branchId: dto.branchId,
        amount,
        note: dto.category,
      },
    );
    return created;
  }

  private async requireBranchOfStore(
    branchId: string | null | undefined,
    storeId: string,
  ) {
    if (!branchId) return;
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { storeId: true },
    });
    if (branch?.storeId !== storeId) {
      throw new BadRequestException('Branch does not belong to the store');
    }
  }

  async update(id: string, dto: UpdateExpenseDto, user?: CurrentUser) {
    const existing = await this.prisma.expense.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Expense ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    await this.requireBranchOfStore(dto.branchId, existing.storeId);
    const nextAmount =
      dto.amount !== undefined
        ? new Decimal(dto.amount).toDecimalPlaces(2)
        : undefined;
    const updated = await this.prisma.expense.update({
      where: { id },
      data: {
        branchId: dto.branchId,
        category: dto.category,
        amount: nextAmount,
        description: dto.description?.trim() || undefined,
        incurredAt: dto.incurredAt ? new Date(dto.incurredAt) : undefined,
      },
      include: expenseInclude,
    });
    await recordExpenseActivity(
      this.prisma,
      'EXPENSE_UPDATED',
      user?.userId ?? null,
      {
        id: existing.id,
        description: dto.description?.trim() || existing.description,
        storeId: existing.storeId,
        branchId: updated.branchId,
        amount: nextAmount ?? existing.amount,
        note: dto.category ?? existing.category,
      },
    );
    return updated;
  }

  async remove(id: string, user?: CurrentUser) {
    const existing = await this.prisma.expense.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Expense ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    const deleted = await this.prisma.expense.delete({ where: { id } });
    await recordExpenseActivity(
      this.prisma,
      'EXPENSE_DELETED',
      user?.userId ?? null,
      {
        id: existing.id,
        description: existing.description,
        storeId: existing.storeId,
        branchId: existing.branchId,
        amount: existing.amount,
        note: existing.category,
      },
    );
    return deleted;
  }
}
