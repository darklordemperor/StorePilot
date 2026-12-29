export function buyerMix(newBuyers: number, returningBuyers: number) {
  const total = newBuyers + returningBuyers;
  const fresh = total ? Math.round(1000 * newBuyers / total) : 0;
  return { total, fresh: fresh / 10, returning: total ? (1000 - fresh) / 10 : 0 };
}

export function validReport(params: URLSearchParams, allowed: string[], today: string) {
  const start = params.get("startDate");
  const end = params.get("endDate");
  const store = params.get("storeId");
  const validDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
  if (["startDate", "endDate", "storeId", "metric"].some(key => params.getAll(key).length > 1)) return false;
  if (store !== null && !allowed.includes(store)) return false;
  if (!["net", "orders", "refunds"].includes(params.get("metric") ?? "net")) return false;
  if (start === null && end === null) return store === null && !params.has("metric");
  return !!start && !!end && validDay(start) && validDay(end) && start <= end && end <= today;
}

export function reportUrl(range: { startDate: string; endDate: string; storeId?: string }, metric: string) {
  const params = new URLSearchParams({ startDate: range.startDate, endDate: range.endDate, metric });
  if (range.storeId) params.set("storeId", range.storeId);
  return "?" + params;
}

// Arithmetic on ISO calendar labels avoids subtracting hours across DST.
export function recentDates(endDate: string, days: 7 | 30 | 90) {
  const start = new Date(endDate + "T00:00:00Z");
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { startDate: start.toISOString().slice(0, 10), endDate };
}

export function direction(change: string) {
  if (Number(change) === 0) return "trendFlat";
  return change.startsWith("-") ? "trendDown" : "trendUp";
}

export function percentage(value: number, maximum: number) {
  return maximum > 0 ? Math.min(100, Math.max(0, (value / maximum) * 100)) : 0;
}

export function plotPoints(values: number[]) {
  const max = Math.max(0, ...values);
  return values.map((value, index) => ({
    x: values.length === 1 ? 50 : (index * 100) / (values.length - 1),
    y: 100 - percentage(value, max),
  }));
}
