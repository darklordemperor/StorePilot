"use client";

import { Download, Upload } from "lucide-react";
import { useState } from "react";
import { Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { usePreferences } from "@/components/app-preferences-provider";
import { api, ApiError } from "@/lib/api";
import type { Branch, ImportProductsResult } from "@/lib/api";
import { parseProductCsv } from "@/lib/product-csv";
import { downloadCsv } from "@/lib/csv";

type ProductCsvImportProps = {
  accessToken: string;
  storeId: string;
  branches: Branch[];
  defaultBranchId?: string;
  onImported: () => void;
};

export function ProductCsvImport({
  accessToken,
  storeId,
  branches,
  defaultBranchId,
  onImported,
}: ProductCsvImportProps) {
  const { t } = usePreferences();
  const [csvText, setCsvText] = useState("");
  const [branchId, setBranchId] = useState(defaultBranchId ?? "");
  const [preview, setPreview] = useState<ImportProductsResult | null>(null);
  const [error, setError] = useState<ApiError | string>("");
  const [successCount, setSuccessCount] = useState<number | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  function describeIssue(message: string) {
    switch (message) {
      case "Duplicate SKU inside import file": return t("importDuplicateSku");
      case "SKU already exists in this store": return t("importExistingSku");
      case "Duplicate barcode inside import file": return t("importDuplicateBarcode");
      case "Barcode already exists in this store": return t("importExistingBarcode");
      default: return message;
    }
  }

  async function runImport(dryRun: boolean) {
    setError("");
    setSuccessCount(null);
    setPreview(null);
    const { rows, invalidRow } = parseProductCsv(csvText);
    if (invalidRow) {
      setError(t("importInvalidRow").replace("{row}", String(invalidRow)));
      return;
    }
    if (!rows.length) {
      setError(t("importNoRows"));
      return;
    }

    setIsRunning(true);
    try {
      const result = await api.importProducts(accessToken, {
        storeId,
        branchId: branchId || undefined,
        dryRun,
        rows,
      });
      setPreview(dryRun || result.errorCount ? result : null);
      if (!dryRun && result.createdCount > 0) {
        setSuccessCount(result.createdCount);
        setCsvText("");
        onImported();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <Section
      title={t("importCsv")}
      aside={
        <button
          type="button"
          onClick={() =>
            downloadCsv("storepilot-products-template.csv", [
              ["sku", "name", "price", "cost", "category", "openingStock", "barcode"],
              ["COF-SAMPLE-1", "Sample Cold Brew", 4.5, 1.8, "Beverages", 20, "000101"],
              ["BAK-SAMPLE-2", "Sample Butter Croissant", 3.75, 1.4, "Bakery", 15, "000102"],
            ])
          }
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-ui-border bg-surface px-3 text-xs font-semibold text-primary hover:bg-surface-muted"
        >
          <Download size={14} aria-hidden="true" /> {t("downloadSampleCsv")}
        </button>
      }
    >
      <div className="space-y-3">
        <p className="text-xs text-foreground-secondary">{t("importCsvDescription")}</p>
        <div className="grid gap-3 md:grid-cols-[1fr_240px]">
          <textarea
            rows={4}
            disabled={isRunning}
            value={csvText}
            onChange={(event) => {
              setCsvText(event.target.value);
              setPreview(null);
              setSuccessCount(null);
            }}
            placeholder={"sku,name,price,cost,category,openingStock\nCOF-NEW-01,House Espresso,85,35,Coffee,20"}
            className="w-full rounded-md border border-control-border bg-surface p-3 font-mono text-xs text-foreground shadow-ui-field placeholder:text-foreground-muted"
          />
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-foreground-secondary">
              {t("openingStockBranch")}
              <select
                disabled={isRunning}
                value={branchId}
                onChange={(event) => { setBranchId(event.target.value); setPreview(null); }}
                className="mt-1.5 h-10 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field"
              >
                <option value="">-</option>
                {branches
                  .filter((branch) => branch.storeId === storeId && !branch.archivedAt)
                  .map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isRunning || !csvText.trim()}
                onClick={() => runImport(true)}
                className="h-10 flex-1 rounded-md border border-ui-border bg-surface px-3 text-xs font-semibold text-foreground shadow-ui-control enabled:hover:bg-surface-muted disabled:opacity-50"
              >
                {t("importDryRun")}
              </button>
              <button
                type="button"
                disabled={isRunning || !preview || preview.errorCount > 0 || preview.validCount === 0}
                onClick={() => runImport(false)}
                className="ui-primary-depth inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-bold text-primary-foreground enabled:hover:bg-primary-hover disabled:opacity-50"
              >
                <Upload size={14} /> {t("importConfirm")}
              </button>
            </div>
          </div>
        </div>

        <RequestErrorNotice error={error} />

        {successCount !== null ? (
          <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">
            {t("importCreatedSuccess")} ({successCount})
          </p>
        ) : null}

        {preview ? (
          <div className="rounded-md border border-ui-border bg-surface-subtle p-3 text-xs">
            <div className="flex flex-wrap gap-4 font-semibold">
              <span className="text-success">
                {t("importValidRows")}: {preview.validCount}
              </span>
              <span className={preview.errorCount > 0 ? "text-danger" : "text-foreground-secondary"}>
                {t("importErrorRows")}: {preview.errorCount}
              </span>
            </div>
            {preview.errors.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-danger">
                {preview.errors.slice(0, 10).map((item) => (
                  <li key={`${item.row}-${item.sku}`}>
                    {t("importRow")} {item.row} ({item.sku || "-"}): {item.message.split(", ").map(describeIssue).join(", ")}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </Section>
  );
}
