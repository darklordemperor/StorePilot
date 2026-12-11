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

describe('STAFF branch isolation helpers', () => {
  const { resolveTenantBranchId, assertBranchAccess } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('./tenant-scope') as typeof import('./tenant-scope');

  it('scopes STAFF to their assigned branch when isolation is enabled and allows OWNER/MANAGER store-wide', () => {
    const staff = {
      userId: 'u-s',
      email: 'staff@local',
      role: 'STAFF' as const,
      storeId: 's-1',
      branchId: 'b-1',
    };
    const manager = {
      userId: 'u-m',
      email: 'mgr@local',
      role: 'MANAGER' as const,
      storeId: 's-1',
      branchId: 'b-1',
    };

    expect(resolveTenantBranchId(staff, undefined, false)).toBeUndefined();
    expect(resolveTenantBranchId(staff, undefined, true)).toBe('b-1');
    expect(resolveTenantBranchId(staff, 'b-1', true)).toBe('b-1');
    expect(() => resolveTenantBranchId(staff, 'b-2', true)).toThrow(
      'Staff users are restricted to their assigned branch',
    );
    expect(resolveTenantBranchId(manager, 'b-2', true)).toBe('b-2');

    expect(() => assertBranchAccess(staff, 'b-1', true)).not.toThrow();
    expect(() => assertBranchAccess(staff, 'b-2', true)).toThrow(
      'Staff users are restricted to their assigned branch',
    );
    expect(() => assertBranchAccess(manager, 'b-2', true)).not.toThrow();
  });
});
