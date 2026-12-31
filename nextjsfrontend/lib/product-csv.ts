import type { ImportProductRowInput } from "./api/catalog.types";
import { moneyValue, quantityValue } from "./field-values.ts";

// One product per line. Keep quoted commas, escaped quotes and barcode leading zeroes.
function cells(line: string) {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"' && quoted && line[i + 1] === '"') {
      value += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && char === ",") {
      values.push(value.trim());
      value = "";
    } else value += char;
  }
  return quoted ? [] : [...values, value.trim()];
}

export function parseProductCsv(raw: string) {
  const rows: ImportProductRowInput[] = [];
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const header = cells(lines[0] ?? "");
  if (header[0]?.toLowerCase() === "sku" && header[1]?.toLowerCase() === "name") lines.shift();
  for (const [index, line] of lines.entries()) {
    const fields = cells(line);
    const [sku, name, priceText, costText, category, stockText, barcode] = fields;
    const amount = (text: string) => /[.]\d{3,}/.test(text) ? null : moneyValue(text);
    const price = amount(priceText ?? "");
    const cost = costText ? amount(costText) : undefined;
    const openingStock = stockText ? quantityValue(stockText, 0) : undefined;
    if (!sku || !name || fields.length > 7 ||
        sku.length > 80 || name.length > 150 || category?.length > 100 || barcode?.length > 100 ||
        price === null || cost === null || openingStock === null) {
      return { rows: [], invalidRow: index + 1 };
    }
    rows.push({ sku, name, price, cost, categoryName: category || undefined, openingStock, barcode: barcode || undefined });
  }
  return { rows, invalidRow: null };
}
