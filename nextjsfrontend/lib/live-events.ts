export type LiveEventType =
  | "SALE_COMPLETED"
  | "CASH_SHIFT_CLOSED"
  | "CASH_SHIFT_REVIEWED"
  | "HELD_CARTS_CHANGED"
  | "LOW_STOCK"
  | "TRANSFER_APPROVED"
  | "HEARTBEAT";

const reporting = ["/statistics", "/finance", "/activity"];
const inventory = ["/inventory-stock", "/stock-movements", "/products", "/supply", ...reporting];
const relations: Record<string, string[]> = {
  "/sales-orders": [...inventory, "/customers", "/crm", "/gift-cards", "/promo-codes", "/cash-shifts"],
  "/cash-shifts": reporting,
  "/products": [...inventory, "/categories", "/purchase-orders", "/sales-orders"],
  "/inventory-stock": inventory,
  "/stock-movements": inventory,
  "/stock-transfers": inventory,
  "/stock-counts": inventory,
  "/purchase-orders": [...inventory, "/suppliers"],
  "/branches": [...inventory, "/stores", "/sales-orders", "/cash-shifts", "/stock-transfers", "/expenses", "/purchase-orders", "/stock-counts"],
  "/stores": [...inventory, "/branches", "/sales-orders", "/cash-shifts", "/customers", "/crm", "/users"],
  "/users": ["/activity", "/cash-shifts", "/stock-movements", "/sales-orders"],
  "/auth": ["/activity", "/users"],
  "/customers": ["/crm", "/sales-orders", ...reporting],
  "/crm": ["/customers", "/promo-codes", ...reporting],
  "/categories": ["/products", ...reporting],
  "/suppliers": ["/products", "/purchase-orders", "/supply", ...reporting],
  "/expenses": [...reporting, "/cash-shifts"],
  "/finance": reporting,
  "/fx-rates": reporting,
  "/promo-codes": ["/crm", ...reporting],
  "/gift-cards": reporting,
  "/held-carts": [],
  "/notifications": [],
  "/webhooks": ["/activity"],
  "/api-keys": ["/activity"],
};

export function mutationGroup(path: string) {
  const group = path.split(/[/?]/, 2)[1];
  return path.startsWith("/") && Object.hasOwn(relations, "/" + group) ? "/" + group : undefined;
}

export function invalidationPathsForMutation(path: string): string[] {
  const group = mutationGroup(path);
  return group ? [...new Set([group, ...relations[group]])] : [];
}

export function invalidationPathsForLiveEvent(eventType: string): string[] {
  switch (eventType) {
    case "SALE_COMPLETED":
      return invalidationPathsForMutation("/sales-orders");
    case "CASH_SHIFT_CLOSED":
    case "CASH_SHIFT_REVIEWED":
      return invalidationPathsForMutation("/cash-shifts");
    case "HELD_CARTS_CHANGED":
      return invalidationPathsForMutation("/held-carts");
    case "LOW_STOCK":
      return invalidationPathsForMutation("/inventory-stock");
    case "TRANSFER_APPROVED":
      return invalidationPathsForMutation("/stock-transfers");
    default:
      return [];
  }
}
