# Why does a busy terminal get HTTP 429?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

The global throttler defaults to 120 requests per 60 seconds. Individual endpoints can impose a smaller budget.

```mermaid
flowchart TD
    A["Request budget"] --> B{"Public auth route?"}
    B -->|Yes| C["Client IP"]
    B -->|No| D{"Verified subject?"}
    D -->|Yes| E["User ID"]
    D -->|No| C
```

## Follow the implementation

[app.module.ts](../../nestbackend/src/app.module.ts)

```ts
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: () => requestLimit(process.env.API_THROTTLE_LIMIT, 120),
        skipIf: () => process.env.THROTTLE_DISABLED === 'true',
      },
```

The [public authentication handlers](../../nestbackend/src/auth/auth.controller.ts) use the client IP even when a caller includes a bearer token. Each route has its own one-minute budget per API process. The default is 15 for registration, login, password recovery and email confirmation. Refresh and logout default to 120. Invalid, fractional or nonpositive limits fall back to the route default. TRUST_PROXY_HOPS defaults to zero. Match it to the deployed proxy chain.

For other routes a verified subject identifies a signed-in caller. Requests without a verified subject use the framework tracker.

[user-throttler.guard.ts](../../nestbackend/src/common/user-throttler.guard.ts)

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
