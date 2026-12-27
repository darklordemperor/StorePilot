# How does another register learn about a sale?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

The API can exchange live updates between instances when REDIS_URL is configured outside tests. Without it an event stays within its process.

```mermaid
flowchart TD
    A["Sale event"] --> B["Redis or local stream"] --> C["Browser invalidation"]
```

## Follow the implementation

[events.service.ts · L43–52](../../nestbackend/src/events/events.service.ts#L43-L52)

```ts
  onModuleInit() {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (redisUrl && process.env.NODE_ENV !== 'test') {
      this.shareThrough(redisUrl);
    }
  }

  onModuleDestroy() {
    this.subscriber?.close();
  }
```

The browser uses incoming events to invalidate resources. The stream signals change and the next API read supplies current data.

[live-events-provider.tsx · L74–85](../../nextjsfrontend/components/live-events-provider.tsx#L74-L85)

```tsx
            for (const eventType of matched) {
              for (const path of invalidationPathsForLiveEvent(eventType)) {
                paths.add(path);
              }
            }
            if (paths.size > 0) {
              clearResourceCache(...paths);
            }
            setLastEventType(matched[matched.length - 1]);
            setEventVersion((current) => current + 1);
            setRevisions((current) => {
              const next = { ...current };
```

## Check the outcome

Compare the subscription lifecycle with the browser callback. Reload after a disconnect because a missed broadcast may leave old totals visible.

Related · [How can a receiver recognize a delivery?](webhooks.md)

---

Previous · [Will Redis downtime stop branch reports?](report-cache.md) · Next · [What happens if a worker crashes?](workers.md)
