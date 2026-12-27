import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { resolvePaginationSkip } from '../common/dto/pagination-query.dto';
import { EventsService } from '../events/events.service';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateHeldCartDto } from './dto/held-cart.dto';

/** Enough for a busy branch, and few enough to look through. */
export const HELD_CART_LIMIT = 30;

const heldCartSelect = {
  id: true,
  storeId: true,
  branchId: true,
  label: true,
  form: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.HeldCartSelect;

/** Sales put aside at one register, to be finished at any of the branch. */
@Injectable()
export class HeldCartsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  findAll(query: PaginationQueryDto) {
    return this.prisma.heldCart.findMany({
      where: { storeId: query.storeId, branchId: query.branchId },
      select: heldCartSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit ?? HELD_CART_LIMIT,
      skip: resolvePaginationSkip(query),
    });
  }

  async create({ branchId, label, form }: CreateHeldCartDto, userId: string) {
    const cart = await this.prisma.$transaction(async (tx) => {
      // The lock keeps two registers from both taking the last place.
      const [branch] = await tx.$queryRaw<Array<{ storeId: string }>>`
        SELECT "storeId" FROM "Branch"
        WHERE "id" = ${branchId} AND "archivedAt" IS NULL FOR NO KEY UPDATE
      `;
      if (!branch) throw new BadRequestException('Choose an active branch');
      const held = await tx.heldCart.count({ where: { branchId } });
      if (held >= HELD_CART_LIMIT) {
        throw new BadRequestException(
          `This branch already holds ${HELD_CART_LIMIT} carts. Resume or delete one first`,
        );
      }
      return tx.heldCart.create({
        data: {
          branchId,
          storeId: branch.storeId,
          createdById: userId,
          label: label.trim(),
          form: { ...form, lines: form.lines.map((line) => ({ ...line })) },
        },
        select: heldCartSelect,
      });
    });
    this.changed(cart);
    return cart;
  }

  /** Deletes the cart and returns it, so only one register can resume it. */
  async take(id: string) {
    const cart = await this.prisma.heldCart.findUnique({
      where: { id },
      select: heldCartSelect,
    });
    // `delete` would return the cart to both of two requests at the same time.
    const { count } = await this.prisma.heldCart.deleteMany({ where: { id } });
    if (!cart || !count) {
      throw new NotFoundException('This held cart was already taken');
    }
    this.changed(cart);
    return cart;
  }

  private changed({
    storeId,
    branchId,
  }: {
    storeId: string;
    branchId: string;
  }) {
    this.events.emit(storeId, 'HELD_CARTS_CHANGED', { branchId });
  }
}
