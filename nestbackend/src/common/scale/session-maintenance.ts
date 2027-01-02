import { setTimeout as wait } from 'node:timers/promises';
import { rowsPruned } from './session-metrics';
import type { PrismaService } from '../../prisma/prisma.service';

type Writer = Pick<PrismaService, '$executeRaw'>;
const LIMIT = 500;
export const SESSION_BATCH_PAUSE_MS = 250;

// Each statement commits independently. Keep recently revoked evidence even after expiry.
export async function pruneBatch(db: Writer) {
  const tokens = await db.$executeRaw`
 WITH candidates AS (
 SELECT id FROM "RefreshToken" WHERE "expiresAt" < now()
 AND ("revokedAt" IS NULL OR "revokedAt" < now() - interval '7 days')
 ORDER BY "expiresAt" LIMIT 500 FOR UPDATE SKIP LOCKED
 )
 DELETE FROM "RefreshToken" t USING candidates c WHERE t.id=c.id`;
  rowsPruned.inc({ kind: 'tokens' }, tokens);
  const attempts = await db.$executeRaw`
 WITH candidates AS (
 SELECT "emailHash" FROM "SignInAttempt" WHERE "lastAttemptAt" < now() - interval '1 day'
 ORDER BY "lastAttemptAt" LIMIT 500 FOR UPDATE SKIP LOCKED
 )
 DELETE FROM "SignInAttempt" a USING candidates c WHERE a."emailHash"=c."emailHash"`;
  rowsPruned.inc({ kind: 'attempts' }, attempts);
  return { tokens, attempts };
}

export async function pruneSessions(
  db: Writer,
  pause = () => wait(SESSION_BATCH_PAUSE_MS),
) {
  for (let i = 0; i < 200; i++) {
    const { tokens, attempts } = await pruneBatch(db);
    if (tokens < LIMIT && attempts < LIMIT) break;
    if (i < 199) await pause();
  }
}
