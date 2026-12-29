import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import type { Prisma } from '../generated/prisma/client';

export const orderDetailInclude = {
  items: { include: { product: true } },
  payments: { orderBy: { createdAt: 'asc' } },
  promoCode: {
    select: { code: true, type: true, value: true, minOrderAmount: true },
  },
  customer: true,
  branch: true,
  store: { select: { name: true, timezone: true, currency: true } },
  user: { select: PUBLIC_USER_SELECT },
  stockMovements: true,
  refunds: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { items: true, user: { select: PUBLIC_USER_SELECT } },
  },
} satisfies Prisma.SalesOrderInclude;

export type SaleWithItems = Prisma.SalesOrderGetPayload<{
  include: { items: true };
}>;

export const saleInclude = {
  items: { include: { product: true } },
  customer: true,
  branch: true,
  user: { select: PUBLIC_USER_SELECT },
} satisfies Prisma.SalesOrderInclude;
