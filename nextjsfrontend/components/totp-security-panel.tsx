"use client";

import { Check, Copy, ShieldCheck } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { Badge, Field, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError, type TotpSetupResponse } from "@/lib/api";
import { useApiResource } from "@/lib/use-api-resource";

export function TotpSecurityPanel() {
  const { auth, updateUser } = useAuth();
  const { t } = usePreferences();
  const [setupData, setSetupData] = useState<TotpSetupResponse | null>(null);
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | string>("");

  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const enabled = Boolean(auth?.user.totpEnabled);
  const codeLength = code.replace(/[^A-Za-z0-9]/g, "").length;
  const loadCodeCount = useCallback(
    (token: string) => (enabled ? api.countRecoveryCodes(token) : Promise.resolve(null)),
    [enabled],
  );
  const { data: codeCount, reload: reloadCodeCount } = useApiResource(loadCodeCount);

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
      const { recoveryCodes: codes } = await api.enableTotp(auth.accessToken, code.trim());
      setRecoveryCodes(codes);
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
      setRecoveryCodes(null);
      setCode("");
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleNewRecoveryCodes() {
    if (!auth?.accessToken || busy) return;
    setBusy(true);
    setError("");
    try {
      const { recoveryCodes: codes } = await api.replaceRecoveryCodes(auth.accessToken, code.trim());
      setRecoveryCodes(codes);
      setCode("");
      reloadCodeCount();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string) {
    if (!navigator.clipboard) return;
    await navigator.clipboard.writeText(text);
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

        {recoveryCodes ? (
          <div className="space-y-3 rounded-lg border border-ui-border bg-surface-muted p-4">
            <h3 className="text-sm font-semibold text-foreground">{t("recoveryCodes")}</h3>
            <p className="text-sm text-foreground-secondary">{t("recoveryCodesHelp")}</p>
            <ul className="grid gap-2 font-mono text-sm sm:grid-cols-2">
              {recoveryCodes.map((item) => <li key={item} className="select-all">{item}</li>)}
            </ul>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void copyText(recoveryCodes.join("\n"))}
                className="inline-flex min-h-11 items-center gap-1 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-primary hover:bg-surface-muted"
              >
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied ? t("copied") : t("copySecret")}
              </button>
              <PageAction onClick={() => setRecoveryCodes(null)}>{t("recoveryCodesSaved")}</PageAction>
            </div>
          </div>
        ) : null}

        {enabled ? (
          <form onSubmit={handleDisable} className="flex flex-wrap items-end gap-3">
            <div className="min-w-52 flex-1">
              <Field
                label={t("twoFactorOrRecoveryCode")}
                placeholder="123456"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <button
              type="button"
              onClick={() => void handleNewRecoveryCodes()}
              disabled={busy || (codeLength !== 6 && codeLength !== 16)}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-ui-border bg-surface px-4 text-sm font-semibold shadow-ui-control hover:bg-surface-muted disabled:opacity-50"
            >
              {t("newRecoveryCodes")}
            </button>
            <button
              type="submit"
              disabled={busy || (codeLength !== 6 && codeLength !== 16)}
              className="inline-flex min-h-11 items-center justify-center rounded-md border border-rose-200 bg-surface px-4 text-sm font-semibold text-danger shadow-ui-control hover:bg-danger-surface disabled:opacity-50 dark:border-rose-900"
            >
              {t("disableTwoFactor")}
            </button>
            {codeCount ? (
              <p className={`w-full text-sm ${codeCount.remaining < 3 ? "font-semibold text-danger" : "text-foreground-secondary"}`}>
                {t("recoveryCodesLeft").replace("{count}", String(codeCount.remaining))}
              </p>
            ) : null}
          </form>
        ) : setupData ? (
          <form onSubmit={handleEnable} className="space-y-3 rounded-lg border border-ui-border bg-surface-muted p-4">
            <div className="text-xs font-semibold text-foreground-secondary">{t("twoFactorSecretLabel")}</div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-ui-border bg-surface p-2.5">
              <code className="break-all font-mono text-xs font-bold text-foreground">{setupData.secret}</code>
              <button
                type="button"
                onClick={() => void copyText(setupData.secret)}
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
