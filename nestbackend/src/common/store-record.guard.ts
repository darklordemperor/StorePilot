import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { CurrentUser } from '../auth/current-user.decorator';
import { Role } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { assertBranchAccess, assertStoreAccess } from './tenant-scope';

interface RecordScope {
  storeId: string | null;
  branchId?: string | null;
}

const ownStore = { storeId: true } as const;
const branchFields = { id: true, storeId: true } as const;
const branchStore = { branch: { select: branchFields } } as const;
function branchScope(branch?: { id: string; storeId: string } | null) {
  return branch ? { storeId: branch.storeId, branchId: branch.id } : null;
}
const orderScope = { storeId: true, branchId: true } as const;

/** How to find the store of each kind of record. */
const findScope = {
  branch: async (db, id) =>
    branchScope(
      await db.branch.findUnique({ where: { id }, select: branchFields }),
    ),
  category: (db, id) =>
    db.category.findUnique({ where: { id }, select: ownStore }),
  customer: (db, id) =>
    db.customer.findUnique({ where: { id }, select: ownStore }),
  customerSegment: (db, id) =>
    db.customerSegment.findUnique({ where: { id }, select: ownStore }),
  product: (db, id) =>
    db.product.findUnique({ where: { id }, select: ownStore }),
  supplier: (db, id) =>
    db.supplier.findUnique({ where: { id }, select: ownStore }),
  inventoryStock: async (db, id) =>
    branchScope(
      (
        await db.inventoryStock.findUnique({
          where: { id },
          select: branchStore,
        })
      )?.branch,
    ),
  stockMovement: async (db, id) =>
    branchScope(
      (
        await db.stockMovement.findUnique({
          where: { id },
          select: branchStore,
        })
      )?.branch,
    ),
  stockCount: async (db, id) =>
    branchScope(
      (await db.stockCount.findUnique({ where: { id }, select: branchStore }))
        ?.branch,
    ),
  purchaseOrder: async (db, id) =>
    branchScope(
      (
        await db.purchaseOrder.findUnique({
          where: { id },
          select: branchStore,
        })
      )?.branch,
    ),
  // Both branches of a transfer belong to the same store.
  stockTransfer: async (db, id) =>
    (
      await db.stockTransfer.findUnique({
        where: { id },
        select: { sourceBranch: { select: ownStore } },
      })
    )?.sourceBranch,
  salesOrder: (db, id) =>
    db.salesOrder.findUnique({ where: { id }, select: orderScope }),
  salesOrderItem: async (db, id) =>
    (
      await db.salesOrderItem.findUnique({
        where: { id },
        select: { salesOrder: { select: orderScope } },
      })
    )?.salesOrder,
  heldCart: (db, id) =>
    db.heldCart.findUnique({ where: { id }, select: orderScope }),
  user: async (db, id) => {
    const user = await db.user.findUnique({
      where: { id },
      select: { storeId: true, role: true },
    });
    // An owner without a store manages every store, so one store's owner may
    // not change them. Anyone else without a store is waiting to be assigned.
    return user?.role === Role.OWNER && !user.storeId
      ? { storeId: 'all-stores' }
      : user;
  },
} satisfies Record<
  string,
  (db: PrismaService, id: string) => PromiseLike<RecordScope | null | undefined>
>;

type StoreRecordKind = keyof typeof findScope;

const ID_KEY = 'storeRecord:id';
const BODY_KEY = 'storeRecord:body';

/** The kind of record that the `:id` of these routes names. */
export const StoreRecordId = (kind: StoreRecordKind) =>
  SetMetadata(ID_KEY, kind);

/** Body fields that name other records, such as `{ branchId: 'branch' }`. */
export const StoreRecordBody = (fields: Record<string, StoreRecordKind>) =>
  SetMetadata(BODY_KEY, fields);

/** Reads `a.b` from the body, through lists. Validation runs after guards. */
function idsAt(body: unknown, path: string): string[] {
  const values = path
    .split('.')
    .reduce<
      unknown[]
    >((found, key) => found.flat().map((value) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined)), [body]);
  return [
    ...new Set(values.filter((id): id is string => typeof id === 'string')),
  ];
}

/**
 * Refuses requests that name a record of another store. Use it after
 * JwtAuthGuard. Unknown ids pass, so the route can answer 404.
 */
@Injectable()
export class StoreRecordGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const { user, params, body } = context.switchToHttp().getRequest<{
      user?: CurrentUser;
      params: Record<string, string>;
      body: unknown;
    }>();
    if (!user) throw new UnauthorizedException('Authentication required');
    const records: Array<[StoreRecordKind, string]> = [];
    const kind = this.reflector.getAllAndOverride<StoreRecordKind | undefined>(
      ID_KEY,
      targets,
    );
    if (kind && params.id) records.push([kind, params.id]);
    const fields =
      this.reflector.getAllAndOverride<
        Record<string, StoreRecordKind> | undefined
      >(BODY_KEY, targets) ?? {};
    for (const [path, bodyKind] of Object.entries(fields)) {
      for (const id of idsAt(body, path)) records.push([bodyKind, id]);
    }
    if (!records.length) return true;
    if (user.role === Role.OWNER && !user.storeId) return true;

    assertStoreAccess(user, null);
    await Promise.all(
      records.map(async ([recordKind, id]) => {
        const scope: RecordScope | null | undefined = await findScope[
          recordKind
        ](this.prisma, id);
        if (!scope) return;
        assertStoreAccess(user, scope.storeId);
        assertBranchAccess(user, scope.branchId);
      }),
    );
    return true;
  }
}
