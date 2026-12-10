import { ForbiddenException } from '@nestjs/common';
import { Role } from '../generated/prisma/enums';
import { assertStoreAccess, resolveTenantStoreId } from './tenant-scope';

describe('tenant-scope', () => {
  it('allows global OWNER (storeId null) to access any store', () => {
    const owner = {
      userId: 'o-1',
      email: 'owner@storepilot.local',
      role: Role.OWNER,
      storeId: null,
    };
    expect(resolveTenantStoreId(owner, 'store-2')).toBe('store-2');
    expect(() => assertStoreAccess(owner, 'store-2')).not.toThrow();
  });

  it('rejects unassigned STAFF/MANAGER with STORE_ASSIGNMENT_REQUIRED', () => {
    const staff = {
      userId: 's-1',
      email: 'staff@storepilot.local',
      role: Role.STAFF,
      storeId: null,
    };
    expect(() => resolveTenantStoreId(staff)).toThrow(ForbiddenException);
    expect(() => assertStoreAccess(staff, 'store-1')).toThrow(
      ForbiddenException,
    );
  });

  it('scopes assigned users to their own storeId and blocks cross-store requests', () => {
    const manager = {
      userId: 'm-1',
      email: 'manager@storepilot.local',
      role: Role.MANAGER,
      storeId: 'store-1',
    };
    expect(resolveTenantStoreId(manager)).toBe('store-1');
    expect(resolveTenantStoreId(manager, 'store-1')).toBe('store-1');
    expect(() => resolveTenantStoreId(manager, 'store-2')).toThrow(
      ForbiddenException,
    );
    expect(() => assertStoreAccess(manager, 'store-2')).toThrow(
      ForbiddenException,
    );
  });
});
