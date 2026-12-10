import type {
  Branch,
  InventoryStock,
  Product,
  SalesOrder,
  StockMovement,
  Store,
} from "./api";

let activeCurrency = "USD";
let activeTimeZone: string | undefined = undefined;

export function setActiveStoreFormatting(config: {
  currency?: string | null;
  timezone?: string | null;
}) {
  activeCurrency = config.currency?.trim().toUpperCase() || "USD";
  activeTimeZone = config.timezone?.trim() || undefined;
}

export function formatCurrency(
  value: string | number | null | undefined,
  currency?: string,
) {
  const numberValue = Number(value ?? 0);
  const safeValue = Number.isFinite(numberValue) ? numberValue : 0;
  const resolvedCurrency = currency || activeCurrency || "USD";

  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: resolvedCurrency,
    }).format(safeValue);
  } catch {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
    }).format(safeValue);
  }
}

export function formatYmdInTimeZone(
  value: Date | number | string = Date.now(),
  timeZone?: string,
) {
  const date = value instanceof Date ? value : new Date(value);
  const resolved = timeZone ?? activeTimeZone ?? "Asia/Bangkok";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: resolved,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatIsoDateTimeInTimeZone(
  value: Date | number | string,
  timeZone?: string,
) {
  const date = value instanceof Date ? value : new Date(value);
  const resolved = timeZone ?? activeTimeZone ?? "Asia/Bangkok";
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: resolved,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(date)
        .map((p) => [p.type, p.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
  } catch {
    return date.toISOString().slice(0, 19).replace("T", " ");
  }
}

export function formatDateTime(value: string, timeZone?: string) {
  const resolvedTimeZone = timeZone ?? activeTimeZone;
  try {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      ...(resolvedTimeZone ? { timeZone: resolvedTimeZone } : {}),
    }).format(new Date(value));
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  }
}

export function productStock(product: Product, inventory: InventoryStock[]) {
  return inventory
    .filter((item) => item.productId === product.id)
    .reduce((total, item) => total + item.quantity, 0);
}

export function inventoryValue(item: InventoryStock) {
  return item.quantity * Number(item.product?.price ?? 0);
}

export function totalInventoryValue(inventory: InventoryStock[]) {
  return inventory.reduce((total, item) => total + inventoryValue(item), 0);
}

export function lowStockCount(inventory: InventoryStock[]) {
  return inventory.filter((item) => item.quantity <= 10).length;
}

export function activeBranchCount(stores: Store[], branches: Branch[]) {
  const locations = branches.length ? branches : stores.flatMap((store) => store.branches ?? []);
  return locations.filter((branch) => !branch.archivedAt).length;
}

export function totalSales(orders: SalesOrder[]) {
  return orders.reduce((total, order) => total + Number(order.totalAmount ?? 0), 0);
}

export function movementQuantity(movement: StockMovement) {
  if (movement.type === "ADJUSTMENT") {
    return `=${movement.quantity}`;
  }
  return movement.type === "IN" || movement.type === "RETURN"
    ? `+${movement.quantity}`
    : `-${movement.quantity}`;
}
