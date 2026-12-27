export type LiveEventType =
  | "SALE_COMPLETED"
  | "CASH_SHIFT_CLOSED"
  | "CASH_SHIFT_REVIEWED"
  | "HELD_CARTS_CHANGED"
  | "LOW_STOCK"
  | "TRANSFER_APPROVED"
  | "HEARTBEAT";

export function invalidationPathsForLiveEvent(eventType: string): string[] {
  switch (eventType) {
    case "SALE_COMPLETED":
      return ["/sales-orders", "/inventory-stock", "/stock-movements", "/statistics", "/customers"];
    case "CASH_SHIFT_CLOSED":
    case "CASH_SHIFT_REVIEWED":
      return ["/cash-shifts", "/statistics"];
    case "HELD_CARTS_CHANGED":
      return ["/held-carts"];
    case "LOW_STOCK":
      return ["/inventory-stock", "/statistics/alerts"];
    case "TRANSFER_APPROVED":
      return ["/stock-transfers", "/inventory-stock", "/statistics/alerts"];
    default:
      return [];
  }
}
