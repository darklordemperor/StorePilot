# What happens when two tabs refresh?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

An expired access token sends the browser back to the API with its refresh cookie. Client code requests credentials without reading that cookie.

```mermaid
flowchart TD
    A["Cookie request"] --> B["Check replacement"] --> C["Continue or revoke family"]
```

## Follow the implementation

[api.ts · L167–172](../../nextjsfrontend/lib/api.ts#L167-L172)

```ts
  /** The refresh token is in a cookie that scripts cannot read. */
  refresh() {
    return request<AuthResponse>("/auth/refresh", {
      method: "POST",
      credentials: "include",
      body: "{}",
```

A recently replaced token gets special handling through wasJustReplaced with a 30-second grace period. Reuse outside that path can revoke active members of the family.

[auth.service.ts · L280–289](../../nestbackend/src/auth/auth.service.ts#L280-L289)

```ts
    if (token.revokedAt) {
      if (await this.wasJustReplaced(tx, token)) {
        return this.createAuthResponse(token.user, token.familyId, tx);
      }
      await tx.refreshToken.updateMany({
        where: { familyId: token.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return null;
    }
```

## Check the outcome

Read the revokedAt branch through its return. After a denied refresh sign in again. Never paste cookie values into diagnostics.

Related · [Can an importer read orders?](integration-keys.md)

---

Previous · [Why can a correct password still fail?](login.md) · Next · [Can a manager refund another store’s order?](ownership.md)
