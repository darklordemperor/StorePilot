import { ConflictException, Injectable } from '@nestjs/common';
import { recordCatalogArchiveActivity } from '../activity/record-activity';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBranchDto } from './dto/create-branch.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateBranchDto) {
    return this.prisma.branch.create({ data: dto });
  }

  findAll(storeId?: string) {
    return this.prisma.branch.findMany({
      where: storeId ? { storeId } : undefined,
      orderBy: { createdAt: 'desc' },
      include: { store: true },
    });
  }

  findOne(id: string) {
    return this.prisma.branch.findUniqueOrThrow({
      where: { id },
      include: { store: true, inventoryStock: { include: { product: true } } },
    });
  }

  update(id: string, dto: UpdateBranchDto) {
    return this.prisma.$transaction(async (tx) => {
      if (dto.storeId != null) {
        const [branch] = await tx.$queryRaw<Array<{ storeId: string }>>`
          SELECT "storeId" FROM "Branch" WHERE "id" = ${id} FOR NO KEY UPDATE
        `;
        if (branch && branch.storeId !== dto.storeId) {
          const order = await tx.purchaseOrder.findFirst({
            where: { branchId: id },
            select: { id: true },
          });
          if (order)
            throw new ConflictException(
              'A branch with purchase history cannot change stores',
            );
        }
      }
      return tx.branch.update({ where: { id, archivedAt: null }, data: dto });
    });
  }

  remove(id: string, actorId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const archived = await tx.branch.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (archived.count) {
        const outstanding = await tx.purchaseOrder.findFirst({
          where: {
            branchId: id,
            status: {
              in: [
                PurchaseOrderStatus.ORDERED,
                PurchaseOrderStatus.PARTIALLY_RECEIVED,
              ],
            },
          },
          select: { id: true },
        });
        if (outstanding) {
          throw new ConflictException(
            'Receive outstanding purchase orders before archiving the branch',
          );
        }
      }
      const branch = await tx.branch.findUniqueOrThrow({ where: { id } });
      if (archived.count) {
        await recordCatalogArchiveActivity(
          tx,
          'BRANCH_ARCHIVED',
          actorId ?? null,
          {
            id: branch.id,
            label: branch.name,
            storeId: branch.storeId,
            branchId: branch.id,
          },
        );
      }
      return branch;
    });
  }

  restore(id: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const restored = await tx.branch.updateMany({
        where: { id, archivedAt: { not: null } },
        data: { archivedAt: null },
      });
      const branch = await tx.branch.findUniqueOrThrow({ where: { id } });
      if (restored.count) {
        await recordCatalogArchiveActivity(tx, 'BRANCH_RESTORED', actorId, {
          id: branch.id,
          label: branch.name,
          storeId: branch.storeId,
          branchId: branch.id,
        });
      }
      return branch;
    });
  }
}
