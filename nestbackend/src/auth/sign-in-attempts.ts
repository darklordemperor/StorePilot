import { HttpException, HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client';

const MAX_ATTEMPTS = 10;
const LOCK_MINUTES = 15;
const DAY_MS = 24 * 60 * 60_000;

type Db = Pick<Prisma.TransactionClient, '$queryRaw' | 'signInAttempt'>;

// Counted for addresses without an account too, so a lock does not reveal
// which addresses have one. The hash keeps those addresses out of the database.
const hashEmail = (email: string) =>
  createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

/**
 * Counts a sign-in before its password is checked, so simultaneous guesses
 * cannot pass the limit. Attempts during a lock do not make it longer.
 */
export async function claimSignInAttempt(db: Db, email: string) {
  const now = new Date();
  const windowStart = new Date(now.getTime() - LOCK_MINUTES * 60_000);
  const [row] = await db.$queryRaw<
    Array<{ attempts: number; lastAttemptAt: Date }>
  >`
    INSERT INTO "SignInAttempt" AS a ("emailHash", "attempts", "lastAttemptAt")
    VALUES (${hashEmail(email)}, 1, ${now})
    ON CONFLICT ("emailHash") DO UPDATE SET
      "attempts" = CASE
        WHEN a."lastAttemptAt" < ${windowStart} THEN 1
        ELSE LEAST(a."attempts", ${MAX_ATTEMPTS}) + 1
      END,
      "lastAttemptAt" = CASE
        WHEN a."lastAttemptAt" >= ${windowStart} AND a."attempts" >= ${MAX_ATTEMPTS}
        THEN a."lastAttemptAt"
        ELSE ${now}
      END
    RETURNING "attempts", "lastAttemptAt"
  `;
  if (row.attempts > MAX_ATTEMPTS) {
    const waitMs =
      row.lastAttemptAt.getTime() + LOCK_MINUTES * 60_000 - now.getTime();
    const minutes = Math.max(1, Math.ceil(waitMs / 60_000));
    throw new HttpException(
      {
        code: 'SIGN_IN_LOCKED',
        message: `Too many wrong passwords. Try again in ${minutes} min or reset your password`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
  if (row.attempts === 1) {
    await db.signInAttempt.deleteMany({
      where: { lastAttemptAt: { lt: new Date(now.getTime() - DAY_MS) } },
    });
  }
}

/** After a successful sign-in, or a new password. */
export async function clearSignInAttempts(
  db: Pick<Db, 'signInAttempt'>,
  email: string,
) {
  await db.signInAttempt.deleteMany({ where: { emailHash: hashEmail(email) } });
}
