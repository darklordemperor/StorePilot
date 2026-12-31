import {
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { resolveJwtKeyring } from '../auth/jwt-keyring';
import type { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { mutations, type MutationContext } from './mutation-context';
import { assertBranchAccess, resolveTenantStoreId } from './tenant-scope';

type Tx = Prisma.TransactionClient;
function requestedStore(
  body: MutationContext['body'],
  actor: MutationContext['actor'],
) {
  const storeId =
    typeof body.storeId === 'string' ? body.storeId : actor.storeId;
  if (!storeId) throw new BadRequestException('Select a store');
  return storeId;
}

async function tenant(tx: Tx, { actor, id, body, operation }: MutationContext) {
  const where = { id };
  const select = { storeId: true };
  const viaBranch = { branch: { select: { id: true, storeId: true } } };
  let storeId: string | undefined;
  switch (operation) {
    case 'card.adjust':
    case 'card.status':
    case 'card.topUp':
      storeId = (await tx.giftCard.findUnique({ where, select }))?.storeId;
      break;
    case 'points.adjust':
      storeId = (await tx.customer.findUnique({ where, select }))?.storeId;
      break;
    case 'refund':
      storeId = (await tx.salesOrder.findUnique({ where, select }))?.storeId;
      break;
    case 'receipt':
      storeId = (
        await tx.purchaseOrder.findUnique({ where, select: viaBranch })
      )?.branch.storeId;
      break;
    case 'shift.close': {
      const shift = await tx.cashShift.findUnique({ where, select: viaBranch });
      assertBranchAccess(actor, shift?.branch.id);
      storeId = shift?.branch.storeId;
      break;
    }
    case 'transfer.create':
      storeId = (
        await tx.branch.findUnique({
          where: { id: String(body.sourceBranchId) },
          select,
        })
      )?.storeId;
      break;
    case 'transfer.approve':
    case 'transfer.receive':
    case 'transfer.cancel':
      storeId = (
        await tx.stockTransfer.findUnique({
          where,
          select: { sourceBranch: { select } },
        })
      )?.sourceBranch.storeId;
      break;
    default:
      storeId = requestedStore(body, actor);
  }
  if (!storeId) throw new NotFoundException('Mutation target not found');
  resolveTenantStoreId(actor, storeId);
  return storeId;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
  );
}

function snapshotKey(secret: string) {
  return createHmac('sha256', secret)
    .update('StorePilot/mutation-receipt/v1')
    .digest();
}

function seal(
  result: unknown,
  ctx: MutationContext,
  secret: string,
  aad: string,
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', snapshotKey(secret), iv);
  cipher.setAAD(Buffer.from(aad));
  // Do not copy credentials, card codes or bearer receipt tokens into this table.
  const json = JSON.stringify(result, (name, value: unknown) => {
    if (
      [
        'receiptToken',
        'requestHash',
        'idempotencyKey',
        'passwordHash',
        'accessToken',
        'refreshToken',
      ].includes(name)
    )
      return undefined;
    if (ctx.operation.startsWith('card.') && name === 'code') return undefined;
    return value;
  });
  const bytes = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64');
}

async function restore(
  tx: Tx,
  ctx: MutationContext,
  storeId: string,
  response: string,
  secret: string,
  aad: string,
) {
  const data = Buffer.from(response, 'base64');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    snapshotKey(secret),
    data.subarray(0, 12),
  );
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(data.subarray(12, 28));
  const result = JSON.parse(
    Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString(),
  ) as Record<string, unknown>;
  if (ctx.operation.startsWith('card.')) {
    const card = await tx.giftCard.findFirstOrThrow({
      where: { id: String(result.id), storeId },
      select: { code: true },
    });
    result.code = card.code;
  }
  if (ctx.operation === 'checkout' || ctx.operation === 'refund') {
    const order =
      ctx.operation === 'checkout'
        ? (result.salesOrder as Record<string, unknown>)
        : result;
    Object.assign(
      order,
      await tx.salesOrder.findFirstOrThrow({
        where: { id: String(order.id), storeId },
        select: { receiptToken: true, idempotencyKey: true, requestHash: true },
      }),
    );
  }
  return result;
}

export function receiptScope(storeId: string, ctx: MutationContext) {
  return createHash('sha256')
    .update(JSON.stringify([storeId, ctx.actor.userId, ctx.operation, ctx.key]))
    .digest('hex');
}

// Lock and lookup must be separate statements so a waiting reader sees the winner.
async function lockReceipt(tx: Tx, scope: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;
  const [prior] = await tx.$queryRaw<
    { digest: string; response: string }[]
  >`SELECT digest,response FROM "MutationReceipt" WHERE scope=${scope} AND "expiresAt">clock_timestamp()`;
  return prior;
}

async function saveReceipt(
  tx: Tx,
  scope: string,
  digest: string,
  response: string,
) {
  await tx.$executeRaw`INSERT INTO "MutationReceipt" (scope,digest,response,"expiresAt")
 VALUES (${scope},${digest},${response},clock_timestamp()+interval '24 hours')
 ON CONFLICT (scope) DO UPDATE SET digest=excluded.digest,response=excluded.response,"expiresAt"=excluded."expiresAt"`;
  await tx.$executeRaw`DELETE FROM "MutationReceipt" WHERE scope IN (
 SELECT scope FROM "MutationReceipt" WHERE "expiresAt"<=statement_timestamp()
 ORDER BY "expiresAt" LIMIT 32 FOR UPDATE SKIP LOCKED)`;
}

/** write can run again after a database rollback. Use tx for all writes,
 * including queued jobs. Publish live notifications only after resolution.
 */
// Use Read Committed so the statement following the lock sees the winner's commit.
export function mutation<T>(
  db: PrismaService,
  write: (tx: Tx) => Promise<T>,
  options?: { timeout: number },
) {
  const ctx = mutations.getStore();
  if (!ctx)
    return options ? db.$transaction(write, options) : db.$transaction(write);
  return db.$transaction(
    async (tx) => {
      ctx.replay = false;
      const storeId = await tenant(tx, ctx);
      const scope = receiptScope(storeId, ctx);
      const prior = await lockReceipt(tx, scope);
      const ring = resolveJwtKeyring(
        process.env.JWT_KEYS,
        process.env.JWT_SECRET,
      );
      const [kid, snapshot] = prior
        ? (JSON.parse(prior.response) as [string, string])
        : [ring.active.kid, ''];
      const secret = ring.keys.get(kid);
      if (!secret)
        throw new ServiceUnavailableException('Receipt key unavailable');
      const digest = createHmac('sha256', secret)
        .update('StorePilot/request/v1')
        .update(JSON.stringify([scope, ctx.id, canonical(ctx.body)]))
        .digest('hex');
      const aad = scope + digest;
      if (prior) {
        if (prior.digest !== digest)
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Key already used for another request',
          });
        const result = await restore(tx, ctx, storeId, snapshot, secret, aad);
        ctx.replay = true;
        return result as T;
      }
      const result = await write(tx);
      const response = JSON.stringify([kid, seal(result, ctx, secret, aad)]);
      await saveReceipt(tx, scope, digest, response);
      return result;
    },
    { ...options, isolationLevel: 'ReadCommitted' },
  );
}
