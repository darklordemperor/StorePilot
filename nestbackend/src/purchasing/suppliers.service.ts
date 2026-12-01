import { Injectable } from '@nestjs/common';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSupplierDto, UpdateSupplierDto } from './dto/supplier.dto';

@Injectable()
export class SuppliersService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(query: PaginationQueryDto) {
    const search = query.search?.trim();
    return this.prisma.supplier.findMany({
      where: {
        storeId: query.storeId,
        store: query.branchId
          ? { branches: { some: { id: query.branchId } } }
          : undefined,
        name: search ? { contains: search, mode: 'insensitive' } : undefined,
      },
      take: query.limit,
      skip:
        query.offset ??
        (query.page && query.limit
          ? (query.page - 1) * query.limit
          : undefined),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  async create(dto: CreateSupplierDto) {
    await this.prisma.store.findUniqueOrThrow({
      where: { id: dto.storeId },
      select: { id: true },
    });
    return this.prisma.supplier.create({ data: dto });
  }

  update(id: string, dto: UpdateSupplierDto) {
    return this.prisma.supplier.update({ where: { id }, data: dto });
  }
}
