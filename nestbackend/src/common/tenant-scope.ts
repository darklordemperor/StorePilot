import { ForbiddenException } from '@nestjs/common';
import type { CurrentUser } from '../auth/current-user.decorator';
import { Role } from '../generated/prisma/enums';

export function resolveTenantStoreId(
  user: CurrentUser | undefined,
  requestedStoreId?: string,
): string | undefined {
  if (!user) return requestedStoreId;
  if (user.role === Role.OWNER && !user.storeId) {
    return requestedStoreId;
  }
  if (!user.storeId) {
    throw new ForbiddenException({
      code: 'STORE_ASSIGNMENT_REQUIRED',
      message: 'Your account has not been assigned to a store yet',
    });
  }
  if (requestedStoreId && requestedStoreId !== user.storeId) {
    throw new ForbiddenException(
      'You do not have access to the requested store',
    );
  }
  return user.storeId;
}

export function assertStoreAccess(
  user: CurrentUser | undefined,
  recordStoreId: string | null | undefined,
): void {
  if (!user || (user.role === Role.OWNER && !user.storeId)) return;
  if (!user.storeId) {
    throw new ForbiddenException({
      code: 'STORE_ASSIGNMENT_REQUIRED',
      message: 'Your account has not been assigned to a store yet',
    });
  }
  if (recordStoreId && recordStoreId !== user.storeId) {
    throw new ForbiddenException('You do not have access to this store record');
  }
}
