# How are existing sessions checked during key rotation?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

During a rollout a browser may still present a token signed under an earlier key. The key ID lets a configured keyring choose that key.

```mermaid
flowchart TD
    A["Read key ID"] --> B["Select verification key"] --> C["Verify claims"]
```

## Follow the implementation

The [keyring parser](../../nestbackend/src/auth/jwt-keyring.ts) rejects malformed entries and duplicate IDs. In production every accepted key must be at least 32 UTF-8 bytes. Check the active key, older verification keys and the default fallback before restarting any instance.

```ts
  const kid = extractJwtKid(rawJwtToken);
  if (kid) {
    const matched = keyring.keys.get(kid);
    if (matched) {
      return matched;
    }
  }
  return keyring.active.secret;
}
```

An unknown or absent ID falls back to the active key. The verifier still checks the token before trusting the subject.

[user-throttler.guard.ts](../../nestbackend/src/common/user-throttler.guard.ts)

```ts
      const claims = await this.jwtService
        .verifyAsync<JwtPayload>(token, {
          secret: resolveSecretForToken(token, keyring),
        })
        .catch(() => null);
      if (claims?.sub) return `user:${claims.sub}`;
    }
```

## Check the outcome

Compare an unknown ID branch with a configured match using source only. Keep compatible keys across instances through the planned transition or users may need to sign in again.

Related · [Can two tabs use one reset link?](account-recovery.md)

---

Previous · [Why does a busy terminal get HTTP 429?](throttling.md) · Next · [How long must a locked cashier wait?](lockout.md)
