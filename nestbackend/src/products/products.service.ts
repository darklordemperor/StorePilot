import { ConflictException, Injectable } from '@nestjs/common';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateProductDto) {
    return this.prisma.product.create({ data: dto });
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
        { sku: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }

    const skip =
      query?.offset !== undefined
        ? query.offset
        : query?.page && query?.limit
          ? (query.page - 1) * query.limit
          : undefined;

    return this.prisma.product.findMany({
      where,
      take: query?.limit,
      skip,
      orderBy: { createdAt: 'desc' },
      include: { store: true, category: true },
    });
  }

  findOne(id: string) {
    return this.prisma.product.findUniqueOrThrow({
      where: { id },
      include: {
        store: true,
        category: true,
        inventoryStock: { include: { branch: true } },
      },
    });
  }

  update(id: string, dto: UpdateProductDto) {
    return this.prisma.product.update({
      where: { id, archivedAt: null },
      data: dto,
    });
  }

  remove(id: string) {
    return this.prisma.$transaction(async (tx) => {
      const archived = await tx.product.updateMany({
        where: { id, archivedAt: null },
        data: { archivedAt: new Date(), isActive: false },
      });
      if (archived.count) {
        const outstanding = await tx.purchaseOrderLine.findFirst({
          where: {
            productId: id,
            receivedQuantity: { lt: tx.purchaseOrderLine.fields.quantity },
          },
          select: { productId: true },
        });
        if (outstanding) {
          throw new ConflictException(
            'Receive outstanding purchase quantities before archiving this product',
          );
        }
      }
      return tx.product.findUniqueOrThrow({ where: { id } });
    });
  }
}
