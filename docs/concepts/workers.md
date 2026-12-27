# What happens if a worker crashes?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

PostgreSQL lets workers skip locked rows when claiming jobs. A 60-second lease allows recovery after a worker disappears.

```mermaid
flowchart TD
    A["Claim job"] --> B["Execute handler"] --> C["Retry or dead letter"]
```

## Follow the implementation

[job-queue.service.ts · L244–254](../../nestbackend/src/common/scale/job-queue.service.ts#L244-L254)

```ts
          "lockedAt" = ${now.toISOString()}::timestamptz
      WHERE "id" IN (
        SELECT "id" FROM "BackgroundJob"
        WHERE ("status" = 'PENDING' AND "runAt" <= ${now.toISOString()}::timestamptz)
           OR ("status" = 'RUNNING' AND "lockedAt" < ${staleBefore.toISOString()}::timestamptz)
        ORDER BY "runAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id", "type", "name", "payload", "attempts", "maxAttempts", "backoffMs"
    `;
```

Failure delays the next attempt exponentially. At the attempt limit the job becomes DEAD. An external side effect may already have happened before a crash.

[job-queue.service.ts · L270–283](../../nestbackend/src/common/scale/job-queue.service.ts#L270-L283)

```ts
      } else if (job.attempts < job.maxAttempts) {
        await this.updateOwned(job, {
          status: BackgroundJobStatus.PENDING,
          runAt: new Date(Date.now() + job.backoffMs * 2 ** (job.attempts - 1)),
          lockedAt: null,
          lastError: failure,
        });
      } else {
        await this.updateOwned(job, {
          status: BackgroundJobStatus.DEAD,
          finishedAt: new Date(),
          lastError: failure,
        });
        this.logger.warn(
```

## Check the outcome

Compare the first two backoffs with the job base delay. Inspect delivery evidence before replay. Defaults allow four concurrent tasks and a one-second poll.

Related · [Why did the owner miss an email?](digest.md)

---

Previous · [How does another register learn about a sale?](events.md) · Next · [How can a receiver recognize a delivery?](webhooks.md)
