"use client";

import { useRef, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { ApiError, apiMessageKey } from "@/lib/api-error";

export function ErrorReference({ reference }: { reference: string }) {
  const { t } = usePreferences();
  const referenceText = useRef<HTMLElement>(null);
  const [copyStatus, setCopyStatus] = useState<"supportReferenceCopied" | "copySupportReferenceManually" | null>(null);

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference);
      setCopyStatus("supportReferenceCopied");
    } catch {
      const selection = window.getSelection();
      if (selection && referenceText.current) {
        const range = document.createRange();
        range.selectNodeContents(referenceText.current);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setCopyStatus("copySupportReferenceManually");
    }
  }

  return (
    <div className="mt-2 min-w-0 text-xs text-foreground-secondary">
      <p className="font-semibold">{t("supportReference")}</p>
      <code ref={referenceText} className="select-all break-all">{reference}</code>
      <div className="mt-1">
        <button type="button" onClick={copyReference} className="min-h-11 rounded-md border border-control-border bg-surface px-3 text-xs font-semibold text-primary shadow-ui-control hover:bg-surface-muted">
          {t("copySupportReference")}
        </button>
      </div>
      <p role="status">{copyStatus ? t(copyStatus) : ""}</p>
    </div>
  );
}

export function RequestErrorNotice({ error, message, className }: {
  error: Error | string | null;
  message?: string;
  className?: string;
}) {
  const { t } = usePreferences();
  if (!error) return null;
  const fallback = error instanceof ApiError ? t(apiMessageKey(error)) : typeof error === "string" ? error : error.message;
  const reference = error instanceof ApiError ? error.reference : undefined;
  return (
    <div className={className ?? "text-sm text-danger"}>
      <p role="alert">{message ?? fallback}</p>
      {reference ? <ErrorReference key={reference} reference={reference} /> : null}
    </div>
  );
}
