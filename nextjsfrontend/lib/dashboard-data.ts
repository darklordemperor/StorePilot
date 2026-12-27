import type {
  Branch,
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

// Share immutable Intl formatters across table cells, never formatted user data.
const moneyFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function moneyFormat(currency: string) {
  let format = moneyFormats.get(currency);
  if (!format) {
    format = new Intl.NumberFormat("en-US", { style: "currency", currency });
    if (moneyFormats.size >= 32) moneyFormats.clear();
    moneyFormats.set(currency, format);
  }
  return format;
}

function dateFormat(timeZone?: string) {
  const key = timeZone ?? "";
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium", timeStyle: "short", ...(timeZone ? { timeZone } : {}),
    });
    if (dateFormats.size >= 32) dateFormats.clear();
    dateFormats.set(key, format);
  }
  return format;
}

export function formatCurrency(
  value: string | number | null | undefined,
  currency?: string,
) {
  const numberValue = Number(value ?? 0);
  const safeValue = Number.isFinite(numberValue) ? numberValue : 0;
  const resolvedCurrency = currency || activeCurrency || "USD";

  try {
    return moneyFormat(resolvedCurrency).format(safeValue);
  } catch {
    return moneyFormat("USD").format(safeValue);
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
    return dateFormat(resolvedTimeZone).format(new Date(value));
  } catch {
    return dateFormat().format(new Date(value));
  }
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
