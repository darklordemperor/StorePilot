import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client';
import { encodeBase32, verifyTotpCode } from './totp.util';

const CODE_COUNT = 10;
const CODE_LENGTH = 16;

/** Hashing without salt is enough: a code holds 80 random bits. */
const hashCode = (code: string) =>
  createHash('sha256')
    .update(code.toUpperCase().replace(/[^A-Z2-7]/g, ''))
    .digest('hex');

export function createRecoveryCodes() {
  const codes = Array.from({ length: CODE_COUNT }, () =>
    encodeBase32(randomBytes(10)).replace(/.{4}(?=.)/g, '$&-'),
  );
  return { codes, hashes: codes.map(hashCode) };
}

/** Accepts the code from the app, or uses up one recovery code. */
export async function verifySecondFactor(
  db: Pick<Prisma.TransactionClient, '$executeRaw'>,
  user: { id: string; totpSecret: string },
  code: string,
): Promise<boolean> {
  if (verifyTotpCode(user.totpSecret, code)) return true;
  if (code.replace(/[^A-Za-z2-7]/g, '').length !== CODE_LENGTH) return false;
  const hash = hashCode(code);
  // One statement, so the same code cannot be used twice at once.
  const used = await db.$executeRaw`
    UPDATE "User"
    SET "totpRecoveryHashes" = array_remove("totpRecoveryHashes", ${hash})
    WHERE "id" = ${user.id} AND ${hash} = ANY("totpRecoveryHashes")
  `;
  return used === 1;
}
