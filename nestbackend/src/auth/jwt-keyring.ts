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

/**
 * Parses `JWT_KEYS` (format: "k2:secret2,k1:secret1" — first key is active for signing)
 * with backward-compatible fallback to single `JWT_SECRET`.
 */
export function resolveJwtKeyring(
  jwtKeysEnv?: string,
  fallbackSecret?: string,
): JwtKeyring {
  const keys = new Map<string, string>();
  let active: JwtKeyEntry | null = null;

  if (jwtKeysEnv && jwtKeysEnv.trim().length > 0) {
    for (const rawEntry of jwtKeysEnv.split(',')) {
      const trimmed = rawEntry.trim();
      if (!trimmed) continue;
      const sep = trimmed.indexOf(':');
      if (sep <= 0 || sep === trimmed.length - 1) continue;
      const kid = trimmed.slice(0, sep).trim();
      const secret = trimmed.slice(sep + 1).trim();
      if (!kid || !secret) continue;
      keys.set(kid, secret);
      if (!active) {
        active = { kid, secret };
      }
    }
  }

  if (fallbackSecret && fallbackSecret.trim().length > 0) {
    const trimmedFallback = fallbackSecret.trim();
    if (!keys.has('default')) {
      keys.set('default', trimmedFallback);
    }
    if (!active) {
      active = { kid: 'default', secret: trimmedFallback };
    }
  }

  if (!active) {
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

  return { active, keys };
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
