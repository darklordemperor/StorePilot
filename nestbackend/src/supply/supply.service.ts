import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { CurrentUser } from '../auth/current-user.decorator';
import { resolveTenantStoreId } from '../common/tenant-scope';
import { resolveStoreTimezone } from '../common/timezone';
import { recordPurchaseActivity } from '../activity/record-activity';
import type { TransactionClient } from '../inventory/inventory-domain.service';
import { PrismaService } from '../prisma/prisma.service';
import type { PlanQuery, ConfirmPlan } from './plan.dto';
import { period } from './health';
import { levels } from './levels';
import { suppliers } from './lead';
import { commitments } from './route';
import { plan } from './planning';

const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const inputs = (q: PlanQuery) =>
  Object.entries(q)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));

function scope(q: PlanQuery, user: CurrentUser) {
  const storeId = resolveTenantStoreId(user, q.storeId);
  if (!storeId || q.sourceBranchId === q.branchId)
    throw new BadRequestException('Select a store and distinct branches');
  return storeId;
}

async function calculate(
  tx: TransactionClient,
  storeId: string,
  q: PlanQuery,
  lock: boolean,
) {
  const branches = q.sourceBranchId
    ? [q.branchId, q.sourceBranchId]
    : [q.branchId];
  const active = await tx.$queryRaw<
    Array<{ id: string }>
  >`SELECT id FROM "Branch" WHERE "storeId"=${storeId} AND id=ANY(${branches}::text[]) AND "archivedAt" IS NULL ORDER BY id FOR SHARE`;
  if (active.length !== branches.length)
    throw new NotFoundException('Branch not found');
  if (lock) {
    await tx.$queryRaw`SELECT id FROM "InventoryStock" WHERE "branchId"=ANY(${branches}::text[]) ORDER BY "productId","branchId" FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Supplier" WHERE "storeId"=${storeId} ORDER BY id FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "Product" WHERE "storeId"=${storeId} ORDER BY id FOR SHARE`;
  }
  const timezone = await resolveStoreTimezone(tx, storeId);
  const window = period(new Date(), timezone, q.days ?? 60);
  const rows = await levels(tx, storeId, branches, window);
  const sources = await suppliers(tx, storeId);
  const flows = await commitments(tx, storeId, branches);
  const report = plan({ window, query: q, rows, sources, flows });
  const quote = digest([storeId, inputs(q), report]);
  return { ...report, quote };
}

async function persist(
  tx: TransactionClient,
  report: Awaited<ReturnType<typeof calculate>>,
  actorId: string,
  key: string,
) {
  const { branchId, sourceBranchId, transfers, orders, total } = report;
  if (!orders.length && !transfers.length)
    throw new BadRequestException('No eligible actions on this page');
  const orderIds: string[] = [];
  for (const order of orders) {
    const created = await tx.purchaseOrder.create({
      data: {
        orderNumber: 'SCM-' + key + '-' + orderIds.length,
        branchId,
        supplierId: order.supplierId,
        orderedById: actorId,
        items: { createMany: { data: order.items } },
      },
      select: { id: true, orderNumber: true },
    });
    await recordPurchaseActivity(tx, 'PURCHASE_ORDERED', actorId, {
      ...created,
      branchId,
      amount: order.total,
    });
    orderIds.push(created.id);
  }
  const transfer =
    sourceBranchId && transfers.length
      ? await tx.stockTransfer.create({
          data: {
            sourceBranchId,
            destinationBranchId: branchId,
            requestedById: actorId,
            items: { createMany: { data: transfers } },
          },
          select: { id: true },
        })
      : null;
  return { orderIds, transferId: transfer?.id ?? null, total };
}

@Injectable()
export class SupplyService {
  constructor(private readonly db: PrismaService) {}
  preview(query: PlanQuery, user: CurrentUser) {
    const storeId = scope(query, user);
    return this.db.$transaction((tx) => calculate(tx, storeId, query, false), {
      isolationLevel: 'RepeatableRead',
    });
  }
  confirm(query: PlanQuery, body: ConfirmPlan, user: CurrentUser) {
    const storeId = scope(query, user);
    const requestId = body.requestId.toLowerCase();
    const actorId = user.userId;
    const fingerprint = digest([inputs(query), body.quote, actorId]);
    return this.db.$transaction(
      async (tx) => {
        // Serialize independent quotes for this store before checking the replay record.
        await tx.$queryRaw`SELECT id FROM "Store" WHERE id=${storeId} FOR UPDATE`;
        const prior = await tx.supplyApproval.findUnique({
          where: { storeId_requestId: { storeId, requestId } },
        });
        if (prior) {
          if (prior.fingerprint !== fingerprint)
            throw new ConflictException('Request already used');
          return prior.result;
        }
        const report = await calculate(tx, storeId, query, true);
        if (body.quote !== report.quote)
          throw new ConflictException('Plan changed. Preview again');
        const result = await persist(tx, report, actorId, requestId);
        await tx.supplyApproval.create({
          data: { storeId, requestId, actorId, fingerprint, result },
        });
        return result;
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}
