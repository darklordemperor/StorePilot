# Can two tabs use one reset link?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

An employee needs an email link after losing a password. Without the mail configuration the request can fail before delivery.

```mermaid
flowchart TD
    A["Request email"] --> B["Consume reset record"] --> C["Revoke sessions"]
```

## Follow the implementation

[password-reset.service.ts · L39–47](../../nestbackend/src/auth/password-reset.service.ts#L39-L47)

```ts
  async requestReset(email: string) {
    if (!resolveSmtpConfig()) {
      throw new ServiceUnavailableException({
        code: 'EMAIL_NOT_CONFIGURED',
        message: 'This server cannot send email. Ask an owner for a password',
      });
    }
    // One email per address per minute.
    const minute = Math.floor(Date.now() / 60_000);
```

The transaction consumes a usable record before updating the password. It confirms the address, clears failed sign-ins and revokes outstanding refresh tokens.

[password-reset.service.ts · L111–127](../../nestbackend/src/auth/password-reset.service.ts#L111-L127)

```ts
    await this.prisma.$transaction(async (tx) => {
      // Deleting the token lets only one of two simultaneous requests through.
      const { count } = await tx.passwordResetToken.deleteMany({
        where: usable,
      });
      if (count === 0) throw invalidLink();
      // The link came by email, so this confirms the address too.
      const { email } = await tx.user.update({
        where: { id: reset.userId },
        data: { passwordHash, emailConfirmationPending: false },
        select: { email: true },
      });
      await clearSignInAttempts(tx, email);
      await tx.refreshToken.updateMany({
        where: { userId: reset.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
```

## Check the outcome

Trace a second submit with zero deleted rows. It should fail without changing the password again. Request a new link if the old one is unusable.

Related · [Can an owner lock themselves out through user management?](administration.md)

---

Previous · [How long must a locked cashier wait?](lockout.md) · Next · [What if the authenticator is unavailable?](second-factor.md)
