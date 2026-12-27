# What if the authenticator is unavailable?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

A cashier with two-factor authentication enabled needs a second credential. A saved recovery code can stand in for an authenticator code.

```mermaid
flowchart TD
    A["Authenticator check"] --> B["Recovery code"] --> C["Consume once"]
```

## Follow the implementation

[auth.service.ts · L136–153](../../nestbackend/src/auth/auth.service.ts#L136-L153)

```ts
    if (user.totpEnabled && user.totpSecret) {
      if (!loginDto.totpCode?.trim()) {
        throw new UnauthorizedException(
          'Two-factor authentication code required',
        );
      }
      const { id, totpSecret } = user;
      if (
        !(await verifySecondFactor(
          this.prisma,
          { id, totpSecret },
          loginDto.totpCode,
        ))
      ) {
        throw new UnauthorizedException(
          'Invalid two-factor authentication code',
        );
      }
```

The fallback removes the matching hash in one conditional database operation. Another simultaneous use cannot remove the same stored entry again.

[recovery-codes.ts · L27–36](../../nestbackend/src/auth/recovery-codes.ts#L27-L36)

```ts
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
```

## Check the outcome

Follow the affected-row count. Zero means the fallback failed. Never include a live recovery code in an issue or log.

Related · [Why might the browser block an API connection?](browser-policy.md)

---

Previous · [Can two tabs use one reset link?](account-recovery.md) · Next · [Can an owner lock themselves out through user management?](administration.md)
