import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

const userSelect = {
  ...PUBLIC_USER_SELECT,
  store: true,
  branch: true,
};

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateUserDto) {
    const passwordHash = await bcrypt.hash(dto.password, 12);

    return this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        name: dto.name,
        role: dto.role ?? Role.STAFF,
        storeId: dto.storeId,
        branchId: dto.branchId,
      },
      select: userSelect,
    });
  }

  findAll() {
    return this.prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: userSelect,
    });
  }

  findOne(id: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id },
      select: userSelect,
    });
  }

  async update(id: string, dto: UpdateUserDto, actorId: string) {
    const { password, ...rest } = dto;
    const passwordHash = password ? await bcrypt.hash(password, 12) : undefined;

    return this.prisma.$transaction(async (tx) => {
      let previousRole: Role | undefined;
      if (dto.role) {
        const [current] = await tx.$queryRaw<{ role: Role }[]>`
          SELECT "role" FROM "User" WHERE "id" = ${id} FOR UPDATE
        `;
        previousRole = current?.role;
      }
      const user = await tx.user.update({
        where: { id },
        data: { ...rest, passwordHash },
        select: userSelect,
      });
      if (dto.isBanned) {
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      if (previousRole && previousRole !== user.role) {
        await tx.activityEvent.create({
          data: {
            action: 'USER_ROLE_CHANGED',
            actorId,
            subjectId: user.id,
            subjectLabel: user.name ?? user.id,
            storeId: user.storeId,
            branchId: user.branchId,
            previousRole,
            newRole: user.role,
            createdAt: user.updatedAt,
          },
        });
      }
      return user;
    });
  }

  remove(id: string) {
    return this.prisma.user.delete({
      where: { id },
      select: userSelect,
    });
  }
}
