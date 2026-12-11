"use client";

import { Download, Upload } from "lucide-react";
import { useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError, type ImportCustomerRowInput, type ImportCustomersResult } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { clearResourceCache } from "@/lib/use-api-resource";

function parseCustomerCsv(raw: string): ImportCustomerRowInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  const dataLines = lines[0].toLowerCase().startsWith("name,") ? lines.slice(1) : lines;
  return dataLines
    .map((line) => line.split(",").map((cell) => cell.trim()))
    .filter((cols) => cols.length >= 1 && cols[0])
    .map((cols) => ({
      name: cols[0],
      email: cols[1] || undefined,
      phone: cols[2] || undefined,
      address: cols[3] || undefined,
    }));
}

export function CustomerCsvImport({
  accessToken,
  storeId,
  onImported,
}: {
  accessToken: string;
  storeId: string;
  onImported: () => void;
}) {
  const { t } = usePreferences();
  const [csvText, setCsvText] = useState("");
  const [preview, setPreview] = useState<ImportCustomersResult | null>(null);
  const [error, setError] = useState<ApiError | string>("");
  const [createdCount, setCreatedCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  async function runImport(dryRun: boolean) {
    setError("");
    setCreatedCount(null);
    const rows = parseCustomerCsv(csvText);
    if (!rows.length) {
      setError(t("importNoRows"));
      return;
    }
    setBusy(true);
    try {
      const result = await api.importCustomers(accessToken, { storeId, dryRun, rows });
      setPreview(result);
      if (!dryRun && result.createdCount > 0) {
        setCreatedCount(result.createdCount);
        setCsvText("");
        clearResourceCache("/customers");
        onImported();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title={t("importCsv")}
      aside={
        <button
          type="button"
          onClick={() =>
            downloadCsv("storepilot-customers-template.csv", [
              ["name", "email", "phone", "address"],
              ["Sample Cafe", "buyer@sample.example", "+66 80 111 2222", "10 Main Rd, Bangkok"],
            ])
          }
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-ui-border bg-surface px-3 text-xs font-semibold text-primary hover:bg-surface-muted"
        >
          <Download size={14} aria-hidden="true" /> {t("downloadSampleCsv")}
        </button>
      }
    >
      <div className="space-y-3">
        <textarea
          rows={3}
          value={csvText}
          onChange={(e) => {
            setCsvText(e.target.value);
            setPreview(null);
            setCreatedCount(null);
          }}
          placeholder={"name,email,phone,address\nLina Cafe,lina@example.com,+66801112222,Bangkok"}
          className="w-full rounded-md border border-control-border bg-surface p-3 font-mono text-xs text-foreground shadow-ui-field placeholder:text-foreground-muted"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || !csvText.trim()}
            onClick={() => runImport(true)}
            className="h-10 rounded-md border border-ui-border bg-surface px-3 text-xs font-semibold text-foreground shadow-ui-control enabled:hover:bg-surface-muted disabled:opacity-50"
          >
            {t("importDryRun")}
          </button>
          <button
            type="button"
            disabled={busy || !preview || preview.validCount === 0}
            onClick={() => runImport(false)}
            className="ui-primary-depth inline-flex h-10 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-bold text-primary-foreground enabled:hover:bg-primary-hover disabled:opacity-50"
          >
            <Upload size={14} aria-hidden="true" /> {t("importConfirm")}
          </button>
        </div>
        <RequestErrorNotice error={error} />
        {createdCount !== null ? (
          <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">
            {t("importValidRows")}: {createdCount}
          </p>
        ) : null}
        {preview ? (
          <div className="rounded-md border border-ui-border bg-surface-subtle p-3 text-xs font-semibold">
            <span className="text-success">{t("importValidRows")}: {preview.validCount}</span>
          </div>
        ) : null}
      </div>
    </Section>
  );
}
