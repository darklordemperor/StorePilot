import type { Prisma } from '../generated/prisma/client';
import { PurchaseOrderStatus } from '../generated/prisma/enums';
import type { PurchaseOrderQueryDto } from './dto/purchase-order.dto';

export const purchaseSummaryInclude = {
  branch: { select: { id: true, name: true, storeId: true } },
  supplier: { select: { id: true, name: true, leadTimeDays: true } },
  items: { select: { quantity: true, receivedQuantity: true, unitCost: true } },
} satisfies Prisma.PurchaseOrderInclude;

export const purchaseDetailInclude = {
  ...purchaseSummaryInclude,
  items: {
    orderBy: [{ product: { name: 'asc' } }, { productId: 'asc' }],
    include: { product: { select: { id: true, name: true, sku: true } } },
  },
  receipts: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { items: { orderBy: { productId: 'asc' } } },
  },
} satisfies Prisma.PurchaseOrderInclude;

const statusByView = {
  awaiting: {
    in: [PurchaseOrderStatus.ORDERED, PurchaseOrderStatus.PARTIALLY_RECEIVED],
  },
  received: PurchaseOrderStatus.RECEIVED,
  cancelled: PurchaseOrderStatus.CANCELLED,
} satisfies Record<NonNullable<PurchaseOrderQueryDto['view']>, unknown>;

export function purchaseListQuery(query: PurchaseOrderQueryDto) {
  const search = query.search?.trim();
  const status = query.view ? statusByView[query.view] : undefined;
  return {
    where: {
      branchId: query.branchId,
      supplier: query.storeId ? { storeId: query.storeId } : undefined,
      status,
      OR: search
        ? [
            { orderNumber: { contains: search, mode: 'insensitive' } },
            { supplier: { name: { contains: search, mode: 'insensitive' } } },
          ]
        : undefined,
    },
    skip:
      query.offset ??
      (query.page && query.limit ? (query.page - 1) * query.limit : undefined),
    take: query.limit,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: purchaseSummaryInclude,
  } satisfies Prisma.PurchaseOrderFindManyArgs;
}
