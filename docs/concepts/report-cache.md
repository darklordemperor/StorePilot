# Will Redis downtime stop branch reports?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

Repeated branch comparisons use a 15-second key including store and dates. Each process can serve a local copy.

```mermaid
flowchart TD
    A["Process memory"] --> B["Optional Redis"] --> C["Database loader"]
```

## Follow the implementation

[statistics.service.ts · L51–57](../../nestbackend/src/statistics/statistics.service.ts#L51-L57)

```ts
    if (!this.cache) {
      return getBranchPerformance(this.prisma, query);
    }
    const cacheKey = `stats:branch-performance:${query.storeId ?? 'all'}:${query.startDate}:${query.endDate}`;
    return this.cache.getOrSet(cacheKey, 15_000, () =>
      getBranchPerformance(this.prisma, query),
    );
```

A Redis read error falls through to the loader. Cache population after a miss can increase database work if many requests arrive together.

[cache.service.ts · L69–87](../../nestbackend/src/common/scale/cache.service.ts#L69-L87)

```ts
    if (this.redis) {
      try {
        const raw = await this.redis.get(key);
        if (raw !== null) {
          const parsed = JSON.parse(raw) as T;
          this.set(key, parsed, ttlMs);
          this.hits += 1;
          return parsed;
        }
      } catch (err) {
        this.logger.debug(
          `Redis L2 cache read fallback: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    const fresh = await loader();
    this.set(key, fresh, ttlMs);
    if (this.redis) {
      void this.redis.setPx(key, JSON.stringify(fresh), ttlMs).catch(() => {
```

## Check the outcome

Follow the catch into loader and compare with a parsed hit. A local copy receives its own lifetime. Check the database before relying on immediate cross-server freshness.

Related · [What happens if a worker crashes?](workers.md)

---

Previous · [Why did the product list change after checkout?](browser-cache.md) · Next · [How does another register learn about a sale?](events.md)
