# Why can a correct password still fail?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

A banned employee may still remember a valid password. The server checks account state separately after credential verification.

```mermaid
flowchart TD
    A["Password check"] --> B["Account checks"] --> C["Second factor"]
```

## Follow the implementation

[auth.service.ts · L119–127](../../nestbackend/src/auth/auth.service.ts#L119-L127)

```ts
    );

    if (!user || !isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.isBanned) {
      throw new UnauthorizedException('Your account is banned');
    }
```

Two-factor accounts must also satisfy the code challenge. Check confirmation status before treating every rejection as a forgotten password.

[auth.service.ts · L136–143](../../nestbackend/src/auth/auth.service.ts#L136-L143)

```ts
    if (user.totpEnabled && user.totpSecret) {
      if (!loginDto.totpCode?.trim()) {
        throw new UnauthorizedException(
          'Two-factor authentication code required',
        );
      }
      const { id, totpSecret } = user;
      if (
```

## Check the outcome

Trace the early exits before session creation. Avoid repeating guesses because failed attempts can lock sign-in.

Related · [Can a manager refund another store’s order?](ownership.md)

---

Previous · [Why does a register start in Thai?](preferences.md) · Next · [What happens when two tabs refresh?](sessions.md)
