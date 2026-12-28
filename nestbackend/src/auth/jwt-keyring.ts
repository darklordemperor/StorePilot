export interface JwtKeyEntry {
  kid: string;
  secret: string;
}

/** Published in this repository, so tokens signed with them can be forged. */
const PUBLIC_SECRETS = new Set(['change-me-in-production']);

export interface JwtKeyring {
  active: JwtKeyEntry;
  keys: Map<string, string>;
}

function parseKeys(value?: string): Map<string, string> {
  const keys = new Map<string, string>();
  if (!value?.trim()) return keys;
  for (const entry of value.split(',')) {
    const sep = entry.indexOf(':');
    const kid = entry.slice(0, sep).trim();
    const secret = entry.slice(sep + 1).trim();
    if (sep < 1 || !kid || !secret || keys.has(kid)) {
      throw new Error(
        'JWT_KEYS must contain unique, non-empty kid:secret pairs',
      );
    }
    keys.set(kid, secret);
  }
  return keys;
}

/**
 * Parses `JWT_KEYS` (format: "k2:secret2,k1:secret1" — first key is active for signing)
 * with backward-compatible fallback to single `JWT_SECRET`.
 */
export function resolveJwtKeyring(
  jwtKeysEnv?: string,
  fallbackSecret?: string,
): JwtKeyring {
  const keys = parseKeys(jwtKeysEnv);
  if (fallbackSecret?.trim() && !keys.has('default')) {
    keys.set('default', fallbackSecret.trim());
  }
  const first = keys.entries().next();
  if (first.done) {
    throw new Error('JWT_SECRET or JWT_KEYS is required');
  }

  if (
    process.env.NODE_ENV === 'production' &&
    [...keys.values()].some((secret) => PUBLIC_SECRETS.has(secret))
  ) {
    throw new Error(
      'JWT_SECRET is still the example value. Set it to a long random string.',
    );
  }

  if (
    process.env.NODE_ENV === 'production' &&
    [...keys.values()].some((secret) => Buffer.byteLength(secret, 'utf8') < 32)
  ) {
    throw new Error(
      'Every production JWT signing key must contain at least 32 bytes',
    );
  }
  const [kid, secret] = first.value;
  return { active: { kid, secret }, keys };
}

export function extractJwtKid(rawJwtToken: string): string | undefined {
  const dot = rawJwtToken.indexOf('.');
  if (dot <= 0) return undefined;
  try {
    const headerJson = Buffer.from(
      rawJwtToken.slice(0, dot),
      'base64url',
    ).toString('utf8');
    const parsed = JSON.parse(headerJson) as { kid?: unknown };
    return typeof parsed.kid === 'string' && parsed.kid.length > 0
      ? parsed.kid
      : undefined;
  } catch {
    return undefined;
  }
}

export function resolveSecretForToken(
  rawJwtToken: string,
  keyring: JwtKeyring,
): string {
  const kid = extractJwtKid(rawJwtToken);
  if (kid) {
    const matched = keyring.keys.get(kid);
    if (matched) {
      return matched;
    }
  }
  return keyring.active.secret;
}
