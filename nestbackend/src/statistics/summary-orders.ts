import type { ShiftOrder } from '../cash-shifts/shift-totals';
import type { PrismaService } from '../prisma/prisma.service';

type Row = Omit<ShiftOrder, 'refunds' | 'discountAmount'> & {
  totalCost: string;
  refunds: { amount: string; toGiftCard: boolean; createdAt: string }[];
};

// Collapse ordinary sales by tender. Keep refund and split-payment histories
// separate so the same cash-first rules as the shift report still apply.
export async function summaryOrders(db: PrismaService, storeId?: string) {
  const rows = await db.$queryRaw<Row[]>`
    WITH grouped AS (
      SELECT o."paymentMethod",sum(o."totalAmount")::text AS "totalAmount",
        sum(o."taxAmount")::text AS "taxAmount",sum(o."refundedAmount")::text AS "refundedAmount",
        min(coalesce(o."completedAt",o."createdAt")) AS "completedAt",min(o."cancelledAt") AS "cancelledAt",
        array_agg(o.id) AS ids,
        CASE WHEN o."refundedAmount"=0 AND o."totalAmount">0 AND o."cancelledAt" IS NULL
          AND COALESCE(o."completedAt",o."createdAt")>=timestamptz '1970-01-01 00:00:00+00'
          AND NOT EXISTS (SELECT 1 FROM "SalesOrderPayment" p WHERE p."salesOrderId"=o.id)
          AND NOT EXISTS (SELECT 1 FROM "SalesRefund" r WHERE r."salesOrderId"=o.id)
        THEN NULL ELSE o.id END AS detail
      FROM "SalesOrder" o
      WHERE (${storeId ?? null}::text IS NULL OR o."storeId"=${storeId ?? null}::text)
        AND o.status IN ('COMPLETED','REFUNDED')
      GROUP BY o."paymentMethod",detail
    )
    SELECT g."paymentMethod",g."totalAmount",g."taxAmount",g."refundedAmount",g."completedAt",g."cancelledAt",
      sum((SELECT COALESCE(sum(i."unitCost"*greatest(0,i.quantity-i."refundedQuantity")),0)
           FROM unnest(g.ids) order_id JOIN "SalesOrderItem" i ON i."salesOrderId"=order_id)) OVER ()::text AS "totalCost",
        COALESCE((SELECT json_agg(json_build_object('method',p.method,'amount',p.amount::text))
          FROM "SalesOrderPayment" p WHERE p."salesOrderId"=g.detail),'[]'::json) payments,
        COALESCE((SELECT json_agg(json_build_object('amount',r.amount::text,'toGiftCard',r."toGiftCard",
          'createdAt',r."createdAt") ORDER BY r."createdAt") FROM "SalesRefund" r WHERE r."salesOrderId"=g.detail),'[]'::json) refunds
    FROM grouped g`;
  return {
    cost: rows[0]?.totalCost ?? '0',
    orders: rows.map((row) => ({
      ...row,
      discountAmount: 0,
      refunds: row.refunds.map((r) => ({
        ...r,
        createdAt: new Date(r.createdAt),
      })),
    })),
  };
}
