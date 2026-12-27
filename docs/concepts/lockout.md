# How long must a locked cashier wait?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

Repeated wrong passwords or codes can lock an email independently of the general HTTP budget. The limit is ten attempts with a 15-minute window.

```mermaid
flowchart TD
    A["Claim attempt"] --> B["Check window"] --> C["Wait or reset"]
```

## Follow the implementation

[sign-in-attempts.ts · L5–7](../../nestbackend/src/auth/sign-in-attempts.ts#L5-L7)

```ts
const MAX_ATTEMPTS = 10;
const LOCK_MINUTES = 15;
const DAY_MS = 24 * 60 * 60_000;
```

The next over-limit claim uses the stored timestamp to calculate the remaining wait. SIGN_IN_LOCKED distinguishes this response from an ordinary credential error.

[sign-in-attempts.ts · L39–51](../../nestbackend/src/auth/sign-in-attempts.ts#L39-L51)

```ts
  `;
  if (row.attempts > MAX_ATTEMPTS) {
    const waitMs =
      row.lastAttemptAt.getTime() + LOCK_MINUTES * 60_000 - now.getTime();
    const minutes = Math.max(1, Math.ceil(waitMs / 60_000));
    throw new HttpException(
      {
        code: 'SIGN_IN_LOCKED',
        message: `Too many wrong passwords. Try again in ${minutes} min or reset your password`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
```

## Check the outcome

Inspect the comparison and rounding. With 61 seconds left expect two displayed minutes. Avoid generating failures on a real account.

Related · [What if the authenticator is unavailable?](second-factor.md)

---

Previous · [How are existing sessions checked during key rotation?](keyring.md) · Next · [Can two tabs use one reset link?](account-recovery.md)
