# How are existing sessions checked during key rotation?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

During a rollout a browser may still present a token signed under an earlier key. The key ID lets a configured keyring choose that key.

```mermaid
flowchart TD
    A["Read key ID"] --> B["Select verification key"] --> C["Verify claims"]
```

## Follow the implementation

[jwt-keyring.ts · L88–96](../../nestbackend/src/auth/jwt-keyring.ts#L88-L96)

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

[user-throttler.guard.ts · L26–32](../../nestbackend/src/common/user-throttler.guard.ts#L26-L32)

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
