import { mutation } from '../common/mutation-receipt';
import { isReplay } from '../common/mutation-context';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { EventsService } from '../events/events.service';
import type { Prisma } from '../generated/prisma/client';
import { StockTransferStatus } from '../generated/prisma/enums';
import {
  InventoryDomainService,
  type TransactionClient,
} from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateStockTransferDto,
  type StockTransferLineDto,
} from './dto/create-stock-transfer.dto';

const transferDisplay = {
  sourceBranch: { select: { id: true, name: true, storeId: true } },
  destinationBranch: { select: { id: true, name: true, storeId: true } },
  items: {
    orderBy: { productId: 'asc' },
    include: { product: { select: { id: true, name: true, sku: true } } },
  },
} satisfies Prisma.StockTransferInclude;

type TransferRecord = Prisma.StockTransferGetPayload<{
  include: typeof transferDisplay;
}>;
type TransferChange = Exclude<StockTransferStatus, 'REQUESTED'>;

const previousStatuses: Record<TransferChange, StockTransferStatus[]> = {
  APPROVED: ['REQUESTED'],
  RECEIVED: ['APPROVED'],
  CANCELLED: ['REQUESTED', 'APPROVED'],
};

function presentTransfer(transfer: TransferRecord) {
  const single = transfer.items.length === 1 ? transfer.items[0] : null;
  return {
    ...transfer,
    productId: single?.productId ?? null,
    product: single?.product ?? null,
    quantity: transfer.items.reduce((total, item) => total + item.quantity, 0),
  };
}

@Injectable()
export class StockTransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryDomainService,
    @Optional() private readonly eventsService?: EventsService,
  ) {}

  async findAll(query: PaginationQueryDto) {
    const search = query.search?.trim();
    const where: Prisma.StockTransferWhereInput = {
      sourceBranch: query.storeId ? { storeId: query.storeId } : undefined,
      OR: query.branchId
        ? [
            { sourceBranchId: query.branchId },
            { destinationBranchId: query.branchId },
          ]
        : undefined,
      items: search
        ? {
            some: {
              product: {
                OR: [
                  { name: { contains: search, mode: 'insensitive' } },
                  { sku: { contains: search, mode: 'insensitive' } },
                ],
              },
            },
          }
        : undefined,
    };
    const skip =
      query.offset ??
      (query.page && query.limit ? (query.page - 1) * query.limit : undefined);
    const transfers = await this.prisma.stockTransfer.findMany({
      where,
      skip,
      take: query.limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: transferDisplay,
    });
    return transfers.map(presentTransfer);
  }

  async findOne(id: string) {
    return presentTransfer(
      await this.prisma.stockTransfer.findUniqueOrThrow({
        where: { id },
        include: transferDisplay,
      }),
    );
  }

  create(dto: CreateStockTransferDto, actorId: string) {
    const { sourceBranchId, destinationBranchId, productId, quantity } = dto;
    if (dto.items && (productId != null || quantity != null)) {
      throw new BadRequestException(
        'Pass either items or a single product and quantity',
      );
    }
    const items =
      dto.items ??
      (productId && quantity != null ? [{ productId, quantity }] : []);
    if (!items.length)
      throw new BadRequestException('Add at least one transfer item');
    const products = new Set(items.map((item) => item.productId));
    if (products.size !== items.length)
      throw new BadRequestException(
        'Choose each product only once per transfer',
      );
    return mutation(this.prisma, async (tx) => {
      await this.requireEligibleRoute(tx, {
        sourceBranchId,
        destinationBranchId,
        items,
      });
      const transfer = await tx.stockTransfer.create({
        data: {
          sourceBranchId,
          destinationBranchId,
          requestedById: actorId,
          items: { createMany: { data: items } },
        },
        include: transferDisplay,
      });
      return presentTransfer(transfer);
    });
  }

  approve(id: string, actorId: string) {
    return this.transition(id, actorId, 'APPROVED');
  }

  receive(id: string, actorId: string) {
    return this.transition(id, actorId, 'RECEIVED');
  }

  cancel(id: string, actorId: string) {
    return this.transition(id, actorId, 'CANCELLED');
  }

  private async transition(
    id: string,
    actorId: string,
    target: TransferChange,
  ) {
    const { transfer: committed, changed } = await mutation(
      this.prisma,
      async (tx) => {
        const now = new Date();
        const metadata = {
          APPROVED: { approvedById: actorId, approvedAt: now },
          RECEIVED: { receivedById: actorId, receivedAt: now },
          CANCELLED: { cancelledById: actorId, cancelledAt: now },
        }[target];
        const changed = await tx.stockTransfer.updateMany({
          where: { id, status: { in: previousStatuses[target] } },
          data: { status: target, ...metadata },
        });
        const transfer = await tx.stockTransfer.findUniqueOrThrow({
          where: { id },
          include: transferDisplay,
        });
        if (!changed.count) {
          if (
            transfer.status === target ||
            (target === 'APPROVED' && transfer.status === 'RECEIVED')
          ) {
            return { transfer, changed: false };
          }
          const messages = {
            APPROVED: 'Only a requested transfer can be approved',
            RECEIVED: 'Only an approved transfer can be received',
            CANCELLED: 'Only a requested or approved transfer can be cancelled',
          };
          throw new ConflictException(messages[target]);
        }

        if (target !== 'CANCELLED') {
          await this.requireEligibleRoute(tx, transfer);
          if (target === 'APPROVED')
            await this.requireSourceStock(tx, transfer);
          else await this.inventory.transferStock(tx, transfer, actorId);
        }
        return { transfer, changed: true };
      },
    );
    // Only the winning attempt may notify listeners, after PostgreSQL commits.
    if (
      !isReplay() &&
      changed &&
      target === 'APPROVED' &&
      committed.sourceBranch?.storeId
    ) {
      this.eventsService?.emit(
        committed.sourceBranch.storeId,
        'TRANSFER_APPROVED',
        {
          transferId: committed.id,
        },
      );
    }
    return presentTransfer(committed);
  }

  private async requireSourceStock(
    tx: TransactionClient,
    transfer: TransferRecord,
  ) {
    const balances = await tx.inventoryStock.findMany({
      where: {
        branchId: transfer.sourceBranchId,
        productId: { in: transfer.items.map((item) => item.productId) },
      },
      select: { productId: true, quantity: true },
    });
    const quantities = new Map(
      balances.map((balance) => [balance.productId, balance.quantity]),
    );
    if (
      transfer.items.some(
        (item) =>
          (quantities.get(item.productId) ?? 0) <
          item.quantity + (item.reserveFloor ?? 0),
      )
    ) {
      throw new BadRequestException(
        'The source branch has insufficient stock for this transfer',
      );
    }
  }

  private async requireEligibleRoute(
    tx: TransactionClient,
    input: {
      sourceBranchId: string;
      destinationBranchId: string;
      items: StockTransferLineDto[];
    },
  ) {
    if (input.sourceBranchId === input.destinationBranchId)
      throw new BadRequestException('Choose two different branches');
    const branches = await tx.$queryRaw<Array<{ storeId: string }>>`
      SELECT "storeId" FROM "Branch"
      WHERE "id" IN (${input.sourceBranchId}, ${input.destinationBranchId})
        AND "archivedAt" IS NULL
      ORDER BY "id" FOR SHARE
    `;
    if (branches.length !== 2 || branches[0].storeId !== branches[1].storeId) {
      throw new BadRequestException(
        'Choose two active branches from the same store',
      );
    }
    const productIds = input.items.map((item) => item.productId);
    const products = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Product"
      WHERE "id" = ANY(${productIds}::text[]) AND "storeId" = ${branches[0].storeId}
        AND "isActive" AND "archivedAt" IS NULL ORDER BY "id" FOR SHARE
    `;
    if (products.length !== productIds.length)
      throw new BadRequestException(
        'Choose active products from the same store',
      );
  }
}
