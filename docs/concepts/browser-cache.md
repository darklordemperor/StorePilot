# Why did the product list change after checkout?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

The dashboard shares pending reads by scope and path. A successful response can stay fresh for 30 seconds in a map capped at 150 entries.

```mermaid
flowchart TD
    A["Scoped read"] --> B["Reuse pending work"] --> C["Invalidate affected lists"]
```

## Follow the implementation

[resource-cache.ts · L7–17](../../nextjsfrontend/lib/resource-cache.ts#L7-L17)

```ts
const entries = new Map<string, Entry>();
const freshnessMs = 30_000;
const maxEntries = 150;

export function readResource<T>(scope: string, path: string, load: () => Promise<T>): Promise<T> {
  const key = JSON.stringify([scope, path]);
  const existing = entries.get(key);
  if (existing?.pending) return existing.pending as Promise<T>;
  if (existing?.value && existing.value.expiresAt > Date.now()) {
    return Promise.resolve(existing.value.data as T);
  }
```

The order page clears related data when inventory changes. An already open tab may still need a new read.

[page.tsx · L56–63](../../nextjsfrontend/app/dashboard/sales-orders/page.tsx#L56-L63)

```tsx
  function refreshOrders(stockChanged: boolean) {
    clearResourceCache("/sales-orders");
    setRevision((current) => current + 1);
    if (stockChanged) {
      clearResourceCache("/inventory-stock", "/stock-movements", "/statistics", "/customers/directory");
      setInventoryRevision((current) => current + 1);
    }
  }
```

## Check the outcome

Compare identical paths under different scopes. Expect separate keys. Trace inventory invalidation to the products alias before diagnosing stale prices.

Related · [How does another register learn about a sale?](events.md)

---

Previous · [Will a deadlock repeat the checkout callback?](conflicts.md) · Next · [Will Redis downtime stop branch reports?](report-cache.md)
