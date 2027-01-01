import { contractRequest } from "../lib/api/contract-client";

export async function examples() {
  const summary = await contractRequest("/sales-orders/summary", "get", {});
  const count: number = summary.completedCount;
  await contractRequest("/products", "get", { query: { limit: 5, view: "current" } });
  await contractRequest("/products/{id}/price-history", "get", { path: { id: "abc" } });
  await contractRequest("/products/import", "post", { body: { storeId: "abc", rows: [] } });
  // @ts-expect-error wrong result field
  void summary.count;
  // @ts-expect-error path parameter required
  await contractRequest("/products/{id}/price-history", "get", {});
  // @ts-expect-error unsupported method
  await contractRequest("/sales-orders/summary", "post", {});
  // @ts-expect-error invalid query
  await contractRequest("/products", "get", { query: { limit: "5" } });
  // @ts-expect-error body is mandatory
  await contractRequest("/products/import", "post", {});
  // @ts-expect-error GET has no body
  await contractRequest("/products", "get", { body: {} });
  // @ts-expect-error events require an SSE consumer
  await contractRequest("/events/stream", "get", {});
  // @ts-expect-error CSV needs a stream decoder
  await contractRequest("/sales-orders/report/stream", "get", {});
  return count;
}
