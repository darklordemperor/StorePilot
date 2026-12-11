type CsvCell = string | number;

function encodeCell(value: CsvCell) {
  if (typeof value === "number") return String(value);
  // Keep names and identifiers from being evaluated as spreadsheet formulas.
  const safe = /^[\t\r\n]|^\s*[=+@\-＝＋＠－]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function encodeCsv(rows: ReadonlyArray<ReadonlyArray<CsvCell>>) {
  return "\uFEFF" + rows.map((row) => row.map(encodeCell).join(",")).join("\r\n");
}

export function downloadCsv(filename: string, rows: ReadonlyArray<ReadonlyArray<CsvCell>>) {
  const url = URL.createObjectURL(new Blob([encodeCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
