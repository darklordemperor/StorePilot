import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateStoreDto } from './dto/create-store.dto';
import { UpdateStoreDto } from './dto/update-store.dto';

@Injectable()
export class StoresService {
  constructor(private readonly prisma: PrismaService) {}

  create(createStoreDto: CreateStoreDto) {
    return this.prisma.store.create({ data: createStoreDto });
  }

  findAll(storeId?: string) {
    return this.prisma.store.findMany({
      where: storeId ? { id: storeId } : undefined,
      orderBy: { createdAt: 'desc' },
      include: { branches: true },
    });
  }

  findOne(id: string) {
    return this.prisma.store.findUniqueOrThrow({
      where: { id },
      include: { branches: true, categories: true },
    });
  }

  update(id: string, updateStoreDto: UpdateStoreDto) {
    return this.prisma.store.update({
      where: { id },
      data: updateStoreDto,
    });
  }

  async remove(id: string) {
    try {
      return await this.prisma.store.delete({ where: { id } });
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined;
      // The PostgreSQL adapter reports ON DELETE RESTRICT as SQLSTATE 23001.
      if (
        (error instanceof Error && 'code' in error && error.code === 'P2003') ||
        (typeof cause === 'object' &&
          cause !== null &&
          'code' in cause &&
          cause.code === '23001')
      ) {
        throw new ConflictException(
          'A store with protected inventory or sales history cannot be deleted',
        );
      }
      throw error;
    }
  }
}
