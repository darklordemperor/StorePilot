import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../generated/prisma/enums';
import { RolesGuard } from './roles.guard';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: { getAllAndOverride: jest.Mock };

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    };
    guard = new RolesGuard(reflector as unknown as Reflector);
  });

  function createMockExecutionContext(user?: { role: Role }): ExecutionContext {
    return {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: jest.fn().mockReturnValue({
        getRequest: jest.fn().mockReturnValue({ user }),
      }),
    } as unknown as ExecutionContext;
  }

  it('allows access when no roles are required on handler or class', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const context = createMockExecutionContext({ role: Role.STAFF });

    expect(guard.canActivate(context)).toBe(true);
  });

  it('allows access when required roles list is empty', () => {
    reflector.getAllAndOverride.mockReturnValue([]);
    const context = createMockExecutionContext({ role: Role.STAFF });

    expect(guard.canActivate(context)).toBe(true);
  });

  it('allows access when user has an exact required role', () => {
    reflector.getAllAndOverride.mockReturnValue([Role.OWNER, Role.MANAGER]);
    const context = createMockExecutionContext({ role: Role.MANAGER });

    expect(guard.canActivate(context)).toBe(true);
  });

  it('denies access when user does not have a required role', () => {
    reflector.getAllAndOverride.mockReturnValue([Role.OWNER]);
    const context = createMockExecutionContext({ role: Role.STAFF });

    expect(guard.canActivate(context)).toBe(false);
  });

  it('denies access when user is not present on the request', () => {
    reflector.getAllAndOverride.mockReturnValue([Role.OWNER, Role.STAFF]);
    const context = createMockExecutionContext(undefined);

    expect(guard.canActivate(context)).toBe(false);
  });

  describe('access matrix', () => {
    const matrix: Array<{
      required: Role[];
      userRole: Role;
      expected: boolean;
    }> = [
      { required: [Role.OWNER], userRole: Role.OWNER, expected: true },
      { required: [Role.OWNER], userRole: Role.MANAGER, expected: false },
      { required: [Role.OWNER], userRole: Role.STAFF, expected: false },
      {
        required: [Role.OWNER, Role.MANAGER],
        userRole: Role.MANAGER,
        expected: true,
      },
      {
        required: [Role.OWNER, Role.MANAGER],
        userRole: Role.STAFF,
        expected: false,
      },
      { required: [Role.STAFF], userRole: Role.STAFF, expected: true },
      {
        required: [Role.OWNER, Role.MANAGER, Role.STAFF],
        userRole: Role.STAFF,
        expected: true,
      },
    ];

    matrix.forEach(({ required, userRole, expected }) => {
      it(`evaluates ${userRole} against [${required.join(', ')}] as ${expected}`, () => {
        reflector.getAllAndOverride.mockReturnValue(required);
        const context = createMockExecutionContext({ role: userRole });

        expect(guard.canActivate(context)).toBe(expected);
      });
    });
  });
});
