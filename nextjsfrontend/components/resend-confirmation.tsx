"use client";

import { useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError } from "@/lib/api";

export function ResendConfirmation({ email }: { email: string }) {
  const { t } = usePreferences();
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");

  async function resend() {
    setBusy(true);
    setSent(false);
    setError("");
    try {
      await api.resendConfirmation(email);
      setSent(true);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 text-sm">
      <button type="button" onClick={() => void resend()} disabled={busy} className="min-h-11 font-semibold text-primary disabled:opacity-60">
        {t("resendConfirmation")}
      </button>
      <p role="status" className="font-medium text-success">{sent ? t("confirmationResent") : ""}</p>
      <RequestErrorNotice error={error} />
    </div>
  );
}
