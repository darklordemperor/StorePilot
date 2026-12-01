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
