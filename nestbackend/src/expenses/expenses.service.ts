import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import type { CurrentUser } from '../auth/current-user.decorator';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import { resolvePaginationSkip } from '../common/dto/pagination-query.dto';
import {
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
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

  findAll(query: ExpenseQueryDto, user?: CurrentUser) {
    const storeId = resolveTenantStoreId(user, query.storeId);
    const take = query.limit ?? 50;
    const skip = resolvePaginationSkip(query);
    return this.prisma.expense.findMany({
      where: {
        storeId,
        branchId: query.branchId,
        category: query.category,
      },
      include: expenseInclude,
      orderBy: [{ incurredAt: 'desc' }, { createdAt: 'desc' }],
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
    if (dto.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: dto.branchId },
        select: { storeId: true },
      });
      if (!branch || branch.storeId !== dto.storeId) {
        throw new BadRequestException('Branch does not belong to the store');
      }
    }
    return this.prisma.expense.create({
      data: {
        storeId: dto.storeId,
        branchId: dto.branchId ?? null,
        category: dto.category,
        amount: new Decimal(dto.amount).toDecimalPlaces(2),
        description,
        incurredAt: dto.incurredAt ? new Date(dto.incurredAt) : new Date(),
        recordedById: user?.userId ?? null,
      },
      include: expenseInclude,
    });
  }

  async update(id: string, dto: UpdateExpenseDto, user?: CurrentUser) {
    const existing = await this.prisma.expense.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Expense ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    return this.prisma.expense.update({
      where: { id },
      data: {
        category: dto.category,
        amount:
          dto.amount !== undefined
            ? new Decimal(dto.amount).toDecimalPlaces(2)
            : undefined,
        description: dto.description?.trim() || undefined,
        incurredAt: dto.incurredAt ? new Date(dto.incurredAt) : undefined,
      },
      include: expenseInclude,
    });
  }

  async remove(id: string, user?: CurrentUser) {
    const existing = await this.prisma.expense.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Expense ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    return this.prisma.expense.delete({ where: { id } });
  }
}
