# Why did the owner miss an email?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

An owner can see statistics even when no email is sent. A scheduled digest and the email sender use separate handlers.

```mermaid
flowchart TD
    A["Scheduled job"] --> B["SMTP configuration"] --> C["Recipient check"]
```

## Follow the implementation

[notifications.service.ts · L33–40](../../nestbackend/src/notifications/notifications.service.ts#L33-L40)

```ts
    this.jobQueue?.register(DAILY_DIGEST_JOB, async () => {
      await this.runScheduledDigest();
    });
    this.jobQueue?.register<EmailMessage>(SEND_EMAIL_JOB, async (message) => {
      const config = resolveSmtpConfig();
      if (!config) throw new Error('SMTP_HOST is not set');
      await sendEmail(config, message);
    });
```

The queue path needs SMTP configuration, database access, a queue and recipients. A missing requirement can prevent scheduling a message.

[notifications.service.ts · L193–207](../../nestbackend/src/notifications/notifications.service.ts#L193-L207)

```ts
    if (!resolveSmtpConfig() || !this.prisma || !this.jobQueue) return false;
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: {
        name: true,
        currency: true,
        timezone: true,
        // Only owners can see the digest in the dashboard.
        users: {
          where: { role: Role.OWNER, isBanned: false },
          select: { email: true },
        },
      },
    });
    if (!store?.users.length) return false;
```

## Check the outcome

Check configuration presence and recipient count without displaying addresses. A queued message alone cannot establish inbox delivery.

Related · [Which reference should support collect?](errors.md)

---

Previous · [How can a receiver recognize a delivery?](webhooks.md) · Next · [Where did old delivery history go?](retention.md)
