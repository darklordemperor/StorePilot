// Keep cents exact. Round half up using decimal digits, never binary fractions.
export function moneyValue(raw: string, minimum = 0): number | null {
  if (!/^(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)$/.test(raw)) return null;
  const [units, fraction = ""] = raw.split(".");
  const cents = Number(units + fraction.padEnd(2, "0").slice(0, 2)) + (fraction[2] >= "5" ? 1 : 0);
  if (!Number.isSafeInteger(cents) || cents > 99999999999999 || cents / 100 < minimum) return null;
  return cents / 100;
}

export function quantityValue(raw: string, minimum = 1) {
  const value = Number(raw);
  return /^[0-9]+$/.test(raw) && Number.isSafeInteger(value) && value >= minimum && value <= 2147483647
    ? value : null;
}

function calendarDate(value: string) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validReportDates(start: string, end: string) {
  return calendarDate(start) && calendarDate(end) && start <= end;
}
