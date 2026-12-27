# Why does a busy terminal get HTTP 429?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

The global throttler defaults to 120 requests per 60 seconds. Individual endpoints can impose a smaller budget.

```mermaid
flowchart TD
    A["Request budget"] --> B["Verified subject"] --> C["Fallback tracker"]
```

## Follow the implementation

[app.module.ts · L87–92](../../nestbackend/src/app.module.ts#L87-L92)

```ts
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: Number(process.env.API_THROTTLE_LIMIT) || 120,
        skipIf: () => process.env.THROTTLE_DISABLED === 'true',
      },
```

A verified subject identifies a signed-in caller. Other requests use the framework tracker. TRUST_PROXY_HOPS defaults to zero, so check proxy topology before attributing shared limits.

[user-throttler.guard.ts · L25–34](../../nestbackend/src/common/user-throttler.guard.ts#L25-L34)

```ts
      // Without this check, made-up tokens would each get a new limit.
      const claims = await this.jwtService
        .verifyAsync<JwtPayload>(token, {
          secret: resolveSecretForToken(token, keyring),
        })
        .catch(() => null);
      if (claims?.sub) return `user:${claims.sub}`;
    }
    return super.getTracker(req);
  }
```

## Check the outcome

Compare report limits with the global default. Wait for the window instead of looping. This configuration supplies no evidence of a cluster-wide counter.

Related · [How long must a locked cashier wait?](lockout.md)

---

Previous · [Can an old response replace the next screen?](resource-state.md) · Next · [How are existing sessions checked during key rotation?](keyring.md)
