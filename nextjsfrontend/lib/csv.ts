type CsvCell = string | number;

const DEFAULT_CSV_COOLDOWN_MS = 2_500;
const lastDownloadByFile = new Map<string, { at: number; csv: string }>();

function encodeCell(value: CsvCell) {
  if (typeof value === "number") return String(value);
  // Keep names and identifiers from being evaluated as spreadsheet formulas.
  const safe = /^[\t\r\n]|^\s*[=+@\-＝＋＠－]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function encodeCsv(rows: ReadonlyArray<ReadonlyArray<CsvCell>>) {
  return "\uFEFF" + rows.map((row) => row.map(encodeCell).join(",")).join("\r\n");
}

export function resetCsvDownloadCooldown() {
  lastDownloadByFile.clear();
}

export function downloadCsv(
  filename: string,
  rows: ReadonlyArray<ReadonlyArray<CsvCell>>,
  options?: { cooldownMs?: number },
): boolean {
  const cooldownMs = options?.cooldownMs ?? DEFAULT_CSV_COOLDOWN_MS;
  const now = Date.now();
  const csv = encodeCsv(rows);
  const last = lastDownloadByFile.get(filename);
  // Only a repeat of the same file is skipped. New filters can produce different
  // rows under the same name, and that file must still download.
  if (cooldownMs > 0 && last?.csv === csv && now - last.at < cooldownMs) {
    return false;
  }
  lastDownloadByFile.set(filename, { at: now, csv });
  window.setTimeout(() => {
    if (lastDownloadByFile.get(filename)?.at === now) lastDownloadByFile.delete(filename);
  }, cooldownMs);

  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  return true;
}
