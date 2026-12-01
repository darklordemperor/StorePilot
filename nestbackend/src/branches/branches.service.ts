import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBranchDto } from './dto/create-branch.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateBranchDto) {
    return this.prisma.branch.create({ data: dto });
  }

  findAll() {
    return this.prisma.branch.findMany({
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

  remove(id: string) {
    return this.prisma.$transaction(async (tx) => {
      const archived = await tx.branch.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (archived.count) {
        const outstanding = await tx.purchaseOrder.findFirst({
          where: { branchId: id, status: { not: 'RECEIVED' } },
          select: { id: true },
        });
        if (outstanding) {
          throw new ConflictException(
            'Receive outstanding purchase orders before archiving the branch',
          );
        }
      }
      return tx.branch.findUniqueOrThrow({ where: { id } });
    });
  }
}
