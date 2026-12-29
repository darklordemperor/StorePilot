import { BadRequestException, ConflictException } from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/client';
import { createHash, randomUUID, randomInt } from 'node:crypto';
import type { TransactionClient } from '../../inventory/inventory-domain.service';
import { resolveStoreTimezone } from '../../common/timezone';
import { observationWindow } from '../../statistics/forecast';
import { rfmDefaults } from '../../statistics/segments';
import type { CampaignDto } from './market.dto';

export function preview(q: CampaignDto, ids: string[], now = Date.now()) {
  const startsAt = new Date(q.startsAt),
    endsAt = new Date(q.endsAt);
  if (startsAt.getTime() <= now || endsAt <= startsAt)
    throw new BadRequestException('Choose a future campaign window');
  const available = new Decimal(q.budget).sub(q.cost);
  if (available.lt(0)) throw new BadRequestException('Cost exceeds budget');
  const treated = Math.min(
    500,
    Math.floor(ids.length / 2),
    available.div(q.discount).floor().toNumber(),
  );
  const terms = {
    name: q.name.trim(),
    storeId: q.storeId,
    segment: q.segment,
    startsAt,
    endsAt,
    budget: q.budget,
    cost: q.cost,
    discount: q.discount,
  };
  const quote = createHash('sha256')
    .update(JSON.stringify([terms, ids]))
    .digest('hex');
  return {
    terms,
    quote,
    eligible: ids.length,
    treated,
    control: treated,
    reserved: new Decimal(q.discount).mul(treated).add(q.cost).toFixed(2),
  };
}
export function allocate(ids: string[], size: number) {
  const pool = ids.slice();
  for (let i = 0; i < size * 2; i++) {
    const j = randomInt(i, pool.length);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool
    .slice(0, size * 2)
    .map((customerId, index) => ({
      customerId,
      promoId: index < size ? randomUUID() : null,
    }));
}
async function audience(tx: TransactionClient, q: CampaignDto) {
  const w = observationWindow(
    new Date(),
    await resolveStoreTimezone(tx, q.storeId),
  );
  const rows = await tx.$queryRaw<{ id: string }[]>`
 WITH recent AS (
 SELECT "customerId",count(*) frequency,sum("totalAmount"-"refundedAmount") monetary,
 ${w.until}::date-max(("completedAt" AT TIME ZONE ${w.timezone})::date) age
 FROM "SalesOrder" WHERE "storeId"=${q.storeId} AND status='COMPLETED' AND "totalAmount">"refundedAmount"
 AND "completedAt">=${w.from} AND "completedAt"<${w.end} GROUP BY "customerId")
 SELECT c.id FROM "Customer" c LEFT JOIN recent r ON c.id=r."customerId"
 WHERE c."storeId"=${q.storeId} AND c."marketingOptIn" AND
 (${q.segment}='ALL' OR CASE WHEN r.age IS NULL THEN 'NONE'
 WHEN r.age>${rfmDefaults.dormant} THEN 'DORMANT' WHEN r.age>${rfmDefaults.idle} THEN 'AT_RISK'
 WHEN r.frequency>=${rfmDefaults.frequency} AND r.monetary>=${rfmDefaults.monetary} THEN 'CHAMPION' ELSE 'ACTIVE' END=${q.segment})
 ORDER BY c.id`;
  return rows.map((r) => r.id);
}
export async function planCampaign(
  tx: TransactionClient,
  q: CampaignDto,
  save: boolean,
) {
  if (save)
    await tx.$queryRaw`SELECT id FROM "Store" WHERE id=${q.storeId} FOR NO KEY UPDATE`;
  const ids = await audience(tx, q);
  const plan = preview(q, ids);
  if (!save) return plan;
  if (!plan.treated || plan.quote !== q.quote)
    throw new ConflictException('Preview eligible audience again');
  const existing = await tx.crmCampaign.findUnique({
    where: { id: plan.quote },
  });
  if (existing) return plan;
  const members = allocate(ids, plan.treated);
  const selected = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "Customer" WHERE "storeId"=${q.storeId} AND "marketingOptIn" AND id=ANY(${members.map((m) => m.customerId)}::text[]) ORDER BY id FOR SHARE`;
  if (selected.length !== members.length)
    throw new ConflictException('Consent changed');
  await tx.crmCampaign.create({ data: { ...plan.terms, id: plan.quote } });
  await tx.promoCode.createMany({
    data: members.flatMap((m) =>
      m.promoId
        ? [
            {
              id: m.promoId,
              storeId: q.storeId,
              code: 'CRM' + randomUUID().replaceAll('-', '').toUpperCase(),
              personal: true,
              maxUses: 1,
              startsAt: plan.terms.startsAt,
              expiresAt: plan.terms.endsAt,
              type: 'FIXED' as const,
              value: q.discount,
            },
          ]
        : [],
    ),
  });
  await tx.crmMember.createMany({
    data: members.map((m) => ({ ...m, campaignId: plan.quote })),
  });
  return plan;
}
