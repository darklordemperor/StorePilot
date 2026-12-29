import type { Prisma } from '../generated/prisma/client';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { recordUserAdminActivity } from '../activity/record-activity';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import { clearSignInAttempts } from '../auth/sign-in-attempts';
import { deleteReplacedImage } from '../common/image-upload.util';
import {
  PaginationQueryDto,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

const userSelect = {
  ...PUBLIC_USER_SELECT,
  emailConfirmationPending: true,
  store: true,
  branch: true,
};

async function branchStore(
  db: Pick<Prisma.TransactionClient, 'branch'>,
  branchId: string,
  storeId?: string | null,
) {
  const branch = await db.branch.findUnique({
    where: { id: branchId },
    select: { id: true, storeId: true },
  });
  if (!branch) {
    throw new BadRequestException('Choose a valid branch');
  }
  if (storeId && branch.storeId !== storeId) {
    throw new BadRequestException(
      'Selected branch does not belong to the chosen store',
    );
  }

  return branch.storeId;
}

async function requireOtherOwner(tx: Prisma.TransactionClient, id: string) {
  const otherActiveOwners = await tx.user.count({
    where: { role: Role.OWNER, isBanned: false, id: { not: id } },
  });
  if (otherActiveOwners === 0) {
    throw new ConflictException(
      'At least one active owner account is required',
    );
  }
}

async function invalidateCredentials(
  tx: Prisma.TransactionClient,
  dto: UpdateUserDto,
  id: string,
  email: string,
) {
  if (dto.password) await clearSignInAttempts(tx, email);

  if (dto.email || dto.password || dto.isBanned) {
    // A link sent before this change must not undo it.
    await tx.passwordResetToken.deleteMany({ where: { userId: id } });
  }

  if (dto.isBanned || dto.password) {
    await tx.refreshToken.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}

type UpdatedUser = Prisma.UserGetPayload<{ select: typeof userSelect }>;
async function auditUserUpdate(
  tx: Prisma.TransactionClient,
  actorId: string,
  dto: UpdateUserDto,
  current: Pick<UpdatedUser, 'role' | 'isBanned'> | undefined,
  user: UpdatedUser,
) {
  if (current && dto.role && current.role !== user.role) {
    await tx.activityEvent.create({
      data: {
        action: 'USER_ROLE_CHANGED',
        actorId,
        subjectId: user.id,
        subjectLabel: user.name ?? user.id,
        storeId: user.storeId,
        branchId: user.branchId,
        previousRole: current.role,
        newRole: user.role,
        createdAt: user.updatedAt,
      },
    });
  }

  if (
    current &&
    dto.isBanned !== undefined &&
    current.isBanned !== user.isBanned
  ) {
    await recordUserAdminActivity(
      tx,
      user.isBanned ? 'USER_BANNED' : 'USER_UNBANNED',
      actorId,
      user,
    );
  }
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateUserDto) {
    const storeId = dto.branchId
      ? await branchStore(this.prisma, dto.branchId, dto.storeId)
      : dto.storeId;

    const passwordHash = await bcrypt.hash(dto.password, 12);

    return this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        name: dto.name,
        role: dto.role ?? Role.STAFF,
        storeId,
        branchId: dto.branchId,
      },
      select: userSelect,
    });
  }

  /** An owner of one store sees its users and the ones waiting for a store. */
  findAll(query?: PaginationQueryDto, ownStoreId?: string | null) {
    const search = query?.search?.trim();

    return this.prisma.user.findMany({
      where: {
        storeId: query?.storeId,
        branchId: query?.branchId,
        AND: ownStoreId
          ? {
              OR: [
                { storeId: ownStoreId },
                { storeId: null, role: { not: Role.OWNER } },
              ],
            }
          : undefined,
        OR: search
          ? [
              { name: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
            ]
          : undefined,
      },
      skip: resolvePaginationSkip(query),
      take: query?.limit,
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
    if (id === actorId) {
      if (dto.isBanned === true) {
        throw new BadRequestException('You cannot ban your own account');
      }
      if (dto.role !== undefined && dto.role !== Role.OWNER) {
        throw new BadRequestException('You cannot demote your own account');
      }
    }

    const { password, ...rest } = dto;
    const passwordHash = password ? await bcrypt.hash(password, 12) : undefined;

    return this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<
        Array<{
          role: Role;
          isBanned: boolean;
          storeId: string | null;
          branchId: string | null;
        }>
      >`
        SELECT "role", "isBanned", "storeId", "branchId"
        FROM "User" WHERE "id" = ${id} FOR UPDATE
      `;

      const targetStoreId = dto.storeId ?? current?.storeId ?? undefined;
      if (dto.branchId) {
        await branchStore(tx, dto.branchId, targetStoreId);
      }
      if (
        current &&
        current.role === Role.OWNER &&
        !current.isBanned &&
        ((dto.role !== undefined && dto.role !== Role.OWNER) ||
          dto.isBanned === true)
      ) {
        await requireOtherOwner(tx, id);
      }

      const user = await tx.user.update({
        where: { id },
        data: {
          ...rest,
          passwordHash,
          // An owner who sets the address or password answers for the account.
          ...(dto.email || dto.password
            ? { emailConfirmationPending: false }
            : {}),
        },
        select: userSelect,
      });

      await invalidateCredentials(tx, dto, id, user.email);
      await auditUserUpdate(tx, actorId, dto, current, user);
      return user;
    });
  }

  async remove(id: string, actorId?: string) {
    if (actorId && id === actorId) {
      throw new BadRequestException('You cannot delete your own account');
    }

    const removed = await this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<
        Array<{ role: Role; isBanned: boolean }>
      >`
        SELECT "role", "isBanned" FROM "User" WHERE "id" = ${id} FOR UPDATE
      `;

      if (current && current.role === Role.OWNER && !current.isBanned) {
        await requireOtherOwner(tx, id);
      }

      const deleted = await tx.user.delete({
        where: { id },
        select: userSelect,
      });

      await recordUserAdminActivity(
        tx,
        'USER_DELETED',
        actorId ?? null,
        deleted,
      );

      return deleted;
    });
    await deleteReplacedImage({
      id,
      previousUrl: removed.avatarUrl,
      currentUrl: null,
      subdir: 'avatars',
      publicPrefix: '/api/auth/avatars',
      countUses: (avatarUrl) =>
        this.prisma.user.count({ where: { avatarUrl } }),
    });
    return removed;
  }
}
