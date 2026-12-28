import type { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { CurrentUser } from './current-user.decorator';

/** Matches while the session has not been signed out, replaced or expired. */
export const activeSessionWhere = (sessionId: string) =>
  ({
    familyId: sessionId,
    revokedAt: null,
    expiresAt: { gt: new Date() },
  }) satisfies Prisma.RefreshTokenWhereInput;

export async function isSessionActive(
  prisma: PrismaService,
  user: CurrentUser,
) {
  if (!user.sessionId) return false;
  const session = await prisma.refreshToken.findFirst({
    where: {
      ...activeSessionWhere(user.sessionId),
      userId: user.userId,
      user: { isBanned: false },
    },
    select: { user: { select: { role: true, storeId: true, branchId: true } } },
  });
  return (
    session !== null &&
    session.user.role === user.role &&
    session.user.storeId === (user.storeId ?? null) &&
    session.user.branchId === (user.branchId ?? null)
  );
}
