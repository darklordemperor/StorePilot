"use client";

import { type FormEvent, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError } from "@/lib/api";

const buttonClass =
  "rounded-md border border-ui-border px-2 py-1 text-xs font-semibold shadow-ui-control hover:bg-surface-muted disabled:opacity-50";

/** Lets an owner give another user a new password. */
export function SetPasswordForm({ userId, email }: { userId: string; email: string }) {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const [isOpen, setIsOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");

  function toggle(open: boolean) {
    setIsOpen(open);
    setPassword("");
    setSaved(false);
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.updateUser(auth.accessToken, userId, { password });
      toggle(false);
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  if (!isOpen) {
    return (
      <>
        <button type="button" onClick={() => toggle(true)} className={buttonClass}>
          {t("setPassword")}
        </button>
        <span role="status" className={saved ? "self-center text-xs font-medium text-success" : ""}>
          {saved ? t("setPasswordDone") : ""}
        </span>
      </>
    );
  }

  return (
    <form onSubmit={save} className="flex flex-wrap items-center gap-2">
      <input
        type="password"
        aria-label={`${t("newPassword")} ${email}`}
        placeholder={t("newPassword")}
        autoComplete="new-password"
        required
        minLength={8}
        autoFocus
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        className="h-9 w-40 rounded-md border border-control-border bg-surface px-2 text-xs text-foreground shadow-ui-field"
      />
      <button type="submit" disabled={busy} className={buttonClass}>{t("setPassword")}</button>
      <button type="button" onClick={() => toggle(false)} disabled={busy} className={buttonClass}>{t("cancel")}</button>
      <RequestErrorNotice error={error} className="w-full text-xs text-danger" />
    </form>
  );
}
