import type { PrismaService } from '../prisma/prisma.service';
import type { DailySales, observationWindow } from './forecast';

export type Window = ReturnType<typeof observationWindow>;
export type Reader = Pick<PrismaService, '$queryRaw'>;

export function dailySales(
  db: Reader,
  storeId: string,
  branchId: string,
  window: Window,
) {
  return db.$queryRaw<DailySales[]>`
    SELECT ("completedAt" AT TIME ZONE ${window.timezone})::date::text AS day,
      SUM("totalAmount"-"refundedAmount")::text AS net,
      COUNT(*) FILTER (WHERE "completedAt" IS NULL OR "totalAmount"<0
        OR "refundedAmount"<0 OR "refundedAmount">"totalAmount")::int AS invalid
    FROM "SalesOrder" WHERE "storeId"=${storeId} AND "branchId"=${branchId}
      AND status='COMPLETED'
      AND (("completedAt">=${window.from} AND "completedAt"<${window.end})
        OR ("completedAt" IS NULL AND "createdAt">=${window.from} AND "createdAt"<${window.end}))
    GROUP BY 1`;
}
