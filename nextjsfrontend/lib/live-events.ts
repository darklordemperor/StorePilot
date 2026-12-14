export type LiveEventType =
  | "SALE_COMPLETED"
  | "CASH_SHIFT_CLOSED"
  | "LOW_STOCK"
  | "TRANSFER_APPROVED"
  | "HEARTBEAT";

export function invalidationPathsForLiveEvent(eventType: string): string[] {
  switch (eventType) {
    case "SALE_COMPLETED":
      return ["/sales-orders", "/inventory-stock", "/stock-movements", "/statistics", "/customers"];
    case "CASH_SHIFT_CLOSED":
      return ["/cash-shifts", "/statistics"];
    case "LOW_STOCK":
      return ["/inventory-stock", "/statistics/alerts"];
    case "TRANSFER_APPROVED":
      return ["/stock-transfers", "/inventory-stock", "/statistics/alerts"];
    default:
      return [];
  }
}
