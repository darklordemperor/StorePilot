import type { TransactionClient } from '../inventory/inventory-domain.service';
import { round, stats } from './health';

export interface Delivery {
  promised: number | null;
  first: number | null;
  complete: number | null;
  partial: boolean;
  elapsed: number;
}
export interface Source {
  id: string;
  name: string;
  lead: number;
  minimumOrderUnits?: number;
  packSize?: number;
  history: Delivery[];
}

function deliveryRisk(score: number | null) {
  if (score === null) return 'UNKNOWN';
  if (score >= 95) return 'LOW';
  return score >= 80 ? 'MEDIUM' : 'HIGH';
}

export function leadProfile(source: Source) {
  const completed = source.history
    .flatMap((x) => (x.complete === null ? [] : [x.complete]))
    .sort((a, b) => a - b);
  const n = completed.length;
  const { mean, sd } = stats(completed);
  const first = source.history.flatMap((x) =>
    x.first === null ? [] : [x.first],
  );
  const evaluated = source.history.filter(
    (x) =>
      x.promised !== null && (x.complete !== null || x.elapsed > x.promised),
  );
  const onTime = evaluated.filter(
    (x) => x.complete !== null && x.complete <= (x.promised ?? 0),
  ).length;
  const delays = evaluated.flatMap((x) =>
    x.complete === null ? [] : [Math.max(0, x.complete - (x.promised ?? 0))],
  );
  const score = evaluated.length
    ? round((onTime * 100) / evaluated.length)
    : null;
  const risk = deliveryRisk(score);
  return {
    id: source.id,
    name: source.name,
    minimumOrderUnits: source.minimumOrderUnits ?? 1,
    packSize: source.packSize ?? 1,
    promisedDays: source.lead,
    samples: n,
    evaluated: evaluated.length,
    firstDays: first.length ? round(stats(first).mean) : null,
    averageDays: n ? round(mean) : null,
    medianDays: n
      ? round(
          (completed[Math.floor((n - 1) / 2)] + completed[Math.floor(n / 2)]) /
            2,
        )
      : null,
    p95Days: n ? round(completed[Math.ceil(n * 0.95) - 1]) : null,
    sd: round(sd),
    leadDays: n >= 3 ? Math.ceil(mean) : source.lead,
    confidence: n >= 10 ? 'HIGH' : n >= 3 ? 'MEDIUM' : 'LOW',
    partialPct: source.history.length
      ? round(
          (100 * source.history.filter((x) => x.partial).length) /
            source.history.length,
        )
      : null,
    delayDays: delays.length ? round(stats(delays).mean) : null,
    otifPct: score,
    reliability: score,
    risk,
  };
}
export type Profile = ReturnType<typeof leadProfile>;

export async function suppliers(tx: TransactionClient, storeId: string) {
  const sources = await tx.$queryRaw<Source[]>`
 WITH receipts AS (
 SELECT o.id,o."supplierId",o."promisedDays",o.status,o."createdAt",
 min(r."createdAt") AS first,max(r."createdAt") AS last,count(r.id) AS count
 FROM "PurchaseOrder" o JOIN "Branch" b ON b.id=o."branchId"
 LEFT JOIN "PurchaseReceipt" r ON r."purchaseOrderId"=o.id
 WHERE b."storeId"=${storeId} AND o.status<>'CANCELLED' AND o."createdAt">=now()-interval '180 days'
 GROUP BY o.id
 )
 SELECT s.id,s.name,s."leadTimeDays" AS lead,s."packSize",s."minimumOrderUnits",
 coalesce(jsonb_agg(jsonb_build_object(
 'promised',r."promisedDays",'first',extract(epoch from r.first-r."createdAt")/86400,
 'complete',CASE WHEN r.status='RECEIVED' THEN extract(epoch from r.last-r."createdAt")/86400 END,
 'partial',r.count>1 OR r.status='PARTIALLY_RECEIVED',
 'elapsed',extract(epoch from now()-r."createdAt")/86400
 ) ORDER BY r.id) FILTER(WHERE r.id IS NOT NULL),'[]') history
 FROM "Supplier" s LEFT JOIN receipts r ON r."supplierId"=s.id
 WHERE s."storeId"=${storeId} AND s."archivedAt" IS NULL GROUP BY s.id ORDER BY s.name,s.id`;
  return new Map(sources.map((s) => [s.id, leadProfile(s)]));
}
