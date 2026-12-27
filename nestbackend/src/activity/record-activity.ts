import type { Prisma } from '../generated/prisma/client';
import type { ActivityAction } from '../generated/prisma/enums';

type SaleActivity = Extract<
  ActivityAction,
  | 'SALE_CREATED'
  | 'SALE_COMPLETED'
  | 'SALE_EDITED'
  | 'SALE_CANCELLED'
  | 'SALE_DELETED'
>;

type PurchaseActivity = Extract<
  ActivityAction,
  'PURCHASE_ORDERED' | 'PURCHASE_RECEIVED' | 'PURCHASE_CANCELLED'
>;

type StockCountActivity = Extract<
  ActivityAction,
  'STOCK_COUNT_RECONCILED' | 'STOCK_COUNT_RECOUNT_REQUESTED'
>;

type CatalogArchiveActivity = Extract<
  ActivityAction,
  | 'PRODUCT_ARCHIVED'
  | 'BRANCH_ARCHIVED'
  | 'SUPPLIER_ARCHIVED'
  | 'PRODUCT_RESTORED'
  | 'BRANCH_RESTORED'
  | 'SUPPLIER_RESTORED'
>;

type UserAdminActivity = Extract<
  ActivityAction,
  'USER_BANNED' | 'USER_UNBANNED' | 'USER_DELETED'
>;

type CashShiftActivity = Extract<
  ActivityAction,
  | 'CASH_SHIFT_OPENED'
  | 'CASH_SHIFT_CLOSED'
  | 'CASH_SHIFT_MOVEMENT_RECORDED'
  | 'CASH_SHIFT_REVIEWED'
>;

type PromoCodeActivity = Extract<
  ActivityAction,
  'PROMO_CODE_CREATED' | 'PROMO_CODE_UPDATED' | 'PROMO_CODE_DELETED'
>;

type ExpenseActivity = Extract<
  ActivityAction,
  'EXPENSE_CREATED' | 'EXPENSE_UPDATED' | 'EXPENSE_DELETED'
>;

export function recordSaleActivity(
  tx: Prisma.TransactionClient,
  action: SaleActivity,
  actorId: string | null,
  sale: {
    id: string;
    orderNumber: string;
    branchId: string;
    totalAmount: Prisma.ActivityEventCreateInput['amount'];
  },
  createdAt?: Date,
) {
  return tx.activityEvent.create({
    data: {
      action,
      actorId,
      subjectId: sale.id,
      subjectLabel: sale.orderNumber,
      branchId: sale.branchId,
      amount: sale.totalAmount,
      createdAt,
    },
  });
}

export function recordPurchaseActivity(
  tx: Prisma.TransactionClient,
  action: PurchaseActivity,
  actorId: string | null,
  order: {
    id: string;
    orderNumber: string;
    branchId: string;
    amount?: Prisma.ActivityEventCreateInput['amount'];
    relatedId?: string;
    note?: string | null;
  },
) {
  return tx.activityEvent.create({
    data: {
      action,
      actorId,
      subjectId: order.id,
      subjectLabel: order.orderNumber,
      branchId: order.branchId,
      amount: order.amount,
      relatedId: order.relatedId,
      note: order.note ?? undefined,
    },
  });
}

export function recordStockCountActivity(
  tx: Prisma.TransactionClient,
  action: StockCountActivity,
  actorId: string | null,
  count: {
    id: string;
    branchId: string;
    note?: string | null;
  },
) {
  return tx.activityEvent.create({
    data: {
      action,
      actorId,
      subjectId: count.id,
      subjectLabel: count.id,
      branchId: count.branchId,
      note: count.note ?? undefined,
    },
  });
}

export function recordCatalogArchiveActivity(
  tx: Prisma.TransactionClient,
  action: CatalogArchiveActivity,
  actorId: string | null,
  record: {
    id: string;
    label: string;
    storeId?: string | null;
    branchId?: string | null;
  },
) {
  return tx.activityEvent.create({
    data: {
      action,
      actorId,
      subjectId: record.id,
      subjectLabel: record.label,
      storeId: record.storeId ?? undefined,
      branchId: record.branchId ?? undefined,
    },
  });
}

export function recordUserAdminActivity(
  tx: Prisma.TransactionClient,
  action: UserAdminActivity,
  actorId: string | null,
  user: {
    id: string;
    name?: string | null;
    email?: string | null;
    storeId?: string | null;
    branchId?: string | null;
  },
) {
  return tx.activityEvent.create({
    data: {
      action,
      actorId,
      subjectId: user.id,
      subjectLabel: user.name ?? user.email ?? user.id,
      storeId: user.storeId ?? undefined,
      branchId: user.branchId ?? undefined,
    },
  });
}

export function recordCashShiftActivity(
  tx: Prisma.TransactionClient,
  action: CashShiftActivity,
  actorId: string | null,
  shift: {
    id: string;
    branchId: string;
    branchName: string;
    amount?: Prisma.ActivityEventCreateInput['amount'];
    note?: string | null;
  },
) {
  return tx.activityEvent.create({
    data: {
      action,
      actorId,
      subjectId: shift.id,
      subjectLabel: shift.branchName,
      branchId: shift.branchId,
      amount: shift.amount,
      note: shift.note ?? undefined,
    },
  });
}

export function recordPromoCodeActivity(
  tx: Prisma.TransactionClient,
  action: PromoCodeActivity,
  actorId: string | null,
  promo: {
    id: string;
    code: string;
    storeId: string;
    amount?: Prisma.ActivityEventCreateInput['amount'];
    note?: string | null;
  },
) {
  return tx.activityEvent.create({
    data: {
      action,
      actorId,
      subjectId: promo.id,
      subjectLabel: promo.code,
      storeId: promo.storeId,
      amount: promo.amount,
      note: promo.note ?? undefined,
    },
  });
}

export function recordLoyaltyPointsActivity(
  tx: Prisma.TransactionClient,
  actorId: string | null,
  entry: {
    customerId: string;
    customerName: string;
    storeId: string;
    points: number;
    note?: string | null;
  },
) {
  return tx.activityEvent.create({
    data: {
      action: 'LOYALTY_POINTS_ADJUSTED',
      actorId,
      subjectId: entry.customerId,
      subjectLabel: entry.customerName,
      storeId: entry.storeId,
      quantity: entry.points,
      note: entry.note ?? undefined,
    },
  });
}

export function recordExpenseActivity(
  tx: Prisma.TransactionClient,
  action: ExpenseActivity,
  actorId: string | null,
  expense: {
    id: string;
    description: string;
    storeId: string;
    branchId?: string | null;
    amount?: Prisma.ActivityEventCreateInput['amount'];
    note?: string | null;
  },
) {
  return tx.activityEvent.create({
    data: {
      action,
      actorId,
      subjectId: expense.id,
      subjectLabel: expense.description,
      storeId: expense.storeId,
      branchId: expense.branchId ?? undefined,
      amount: expense.amount,
      note: expense.note ?? undefined,
    },
  });
}
