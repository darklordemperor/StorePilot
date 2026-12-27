# Where did old delivery history go?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

An investigator looking back four months may find no delivery evidence. The default age limit is 90 days and the scheduler checks hourly.

```mermaid
flowchart TD
    A["Hourly check"] --> B["Age cutoff"] --> C["Prune logs"]
```

## Follow the implementation

[history-retention.service.ts · L11–22](../../nestbackend/src/common/scale/history-retention.service.ts#L11-L22)

```ts
const PRUNE_JOB = 'history.prune';
const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_DAYS = 90;

/** Zero keeps everything. */
export function historyRetentionDays(
  value = process.env.HISTORY_RETENTION_DAYS,
): number {
  const days = value?.trim() ? Number(value) : DEFAULT_DAYS;
  return Number.isInteger(days) && days >= 0 ? days : DEFAULT_DAYS;
}
```

The pruning query targets webhook deliveries and digest logs. This policy says nothing about the stock ledger.

[history-retention.service.ts · L70–78](../../nestbackend/src/common/scale/history-retention.service.ts#L70-L78)

```ts
  async prune(now = Date.now()) {
    const days = historyRetentionDays();
    if (!days) return { webhookDeliveries: 0, digestLogs: 0 };
    const where = { createdAt: { lt: new Date(now - days * DAY_MS) } };
    const [deliveries, logs] = await Promise.all([
      this.prisma.webhookDelivery.deleteMany({ where }),
      this.prisma.dailyDigestLog.deleteMany({ where }),
    ]);
    if (deliveries.count || logs.count) {
```

## Check the outcome

Inspect HISTORY_RETENTION_DAYS and compare a record timestamp with the cutoff. Absence after cleanup cannot establish whether an email was sent.

Related · [What does a slow API warning measure?](alerts.md)

---

Previous · [Why did the owner miss an email?](digest.md) · Next · [Which reference should support collect?](errors.md)
