"use client";

import { Check, Copy, ShieldCheck } from "lucide-react";
import { type FormEvent, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { Badge, Field, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError, type TotpSetupResponse } from "@/lib/api";

export function TotpSecurityPanel() {
  const { auth, updateUser } = useAuth();
  const { t } = usePreferences();
  const [setupData, setSetupData] = useState<TotpSetupResponse | null>(null);
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");

  const enabled = Boolean(auth?.user.totpEnabled);

  async function handleStartSetup() {
    if (!auth?.accessToken || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await api.setupTotp(auth.accessToken);
      setSetupData(data);
      setCode("");
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleEnable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.enableTotp(auth.accessToken, code.trim());
      updateUser({ ...auth.user, totpEnabled: true });
      setSetupData(null);
      setCode("");
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.disableTotp(auth.accessToken, code.trim());
      updateUser({ ...auth.user, totpEnabled: false });
      setCode("");
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function copySecret() {
    if (!setupData?.secret || typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(setupData.secret);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Section
      title={t("twoFactorTitle")}
      aside={
        <Badge tone={enabled ? "emerald" : "slate"}>
          {enabled ? t("twoFactorEnabled") : t("twoFactorDisabled")}
        </Badge>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-foreground-secondary">{t("twoFactorDescription")}</p>
        <RequestErrorNotice error={error} />

        {enabled ? (
          <form onSubmit={handleDisable} className="flex flex-wrap items-end gap-3">
            <div className="min-w-52 flex-1">
              <Field
                label={t("twoFactorCode")}
                placeholder="123456"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <button
              type="submit"
              disabled={busy || code.trim().length !== 6}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-rose-200 bg-surface px-4 text-sm font-semibold text-danger shadow-ui-control hover:bg-danger-surface disabled:opacity-50 dark:border-rose-900"
            >
              {t("disableTwoFactor")}
            </button>
          </form>
        ) : setupData ? (
          <form onSubmit={handleEnable} className="space-y-3 rounded-lg border border-ui-border bg-surface-muted p-4">
            <div className="text-xs font-semibold text-foreground-secondary">{t("twoFactorSecretLabel")}</div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-ui-border bg-surface p-2.5">
              <code className="break-all font-mono text-xs font-bold text-foreground">{setupData.secret}</code>
              <button
                type="button"
                onClick={() => void copySecret()}
                className="inline-flex items-center gap-1 rounded-md border border-ui-border px-2 py-1 text-xs font-semibold text-primary hover:bg-surface-muted"
              >
                {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                {copied ? t("copied") : t("copySecret")}
              </button>
            </div>
            <code className="block break-all text-[11px] text-foreground-secondary">{setupData.otpauthUri}</code>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-52 flex-1">
                <Field
                  label={t("twoFactorCode")}
                  placeholder="123456"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
              <PageAction type="submit" disabled={busy || code.trim().length !== 6}>
                <ShieldCheck size={16} aria-hidden="true" /> {t("enableTwoFactor")}
              </PageAction>
            </div>
          </form>
        ) : (
          <PageAction onClick={handleStartSetup} disabled={busy}>
            <ShieldCheck size={16} aria-hidden="true" /> {t("setupTwoFactor")}
          </PageAction>
        )}
      </div>
    </Section>
  );
}
