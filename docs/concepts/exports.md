# What goes into a downloaded sales file?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A manager wants all matching orders despite seeing only one screen. The stream route returns CSV and has a ten-request budget per minute.

```mermaid
flowchart TD
    A["Report filters"] --> B["CSV response"] --> C["Spreadsheet"]
```

## Follow the implementation

[sales-orders.controller.ts · L113–122](../../nestbackend/src/sales-orders/sales-orders.controller.ts#L113-L122)

```ts
  @RequireApiKeyScopes('orders:read')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Get('report/stream')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header(
    'Content-Disposition',
    'attachment; filename="sales-orders-report.csv"',
  )
  @ApiOperation({
    summary:
```

Browser exports have their own cell encoder for quotes and formula-like text. A separate server stream requires its own escaping review.

[csv.ts · L6–15](../../nextjsfrontend/lib/csv.ts#L6-L15)

```ts
function encodeCell(value: CsvCell) {
  if (typeof value === "number") return String(value);
  // Keep names and identifiers from being evaluated as spreadsheet formulas.
  const safe = /^[\t\r\n]|^\s*[=+@\-＝＋＠－]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function encodeCsv(rows: ReadonlyArray<ReadonlyArray<CsvCell>>) {
  return "\uFEFF" + rows.map((row) => row.map(encodeCell).join(",")).join("\r\n");
}
```

## Check the outcome

Read the encoder with a synthetic name beginning with an equals sign. Check the server generator separately before assuming identical formatting.

Related · [Does a supplier return reduce profit like damage?](losses.md)

---

Previous · [Why does midnight change the report?](dates.md) · Next · [Can an operator compare daily totals without replacing them?](rebuild.md)
