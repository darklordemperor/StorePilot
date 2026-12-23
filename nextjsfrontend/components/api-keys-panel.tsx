"use client";

import { Check, Copy, KeyRound, Plus, RefreshCw, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { LoadingState, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { Badge, DataTable, Field, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError, type ApiKeyRecord } from "@/lib/api";
import { formatDateTime } from "@/lib/dashboard-data";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

const AVAILABLE_SCOPES = [
  "orders:read",
  "inventory:read",
  "products:read",
  "customers:read",
  "reports:read",
];

function getKeyStatus(key: ApiKeyRecord): "revoked" | "expired" | "active" {
  if (key.revokedAt) return "revoked";
  if (key.expiresAt && new Date(key.expiresAt).getTime() <= Date.now()) return "expired";
  return "active";
}

export function ApiKeysPanel() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();

  const loadKeys = useCallback(
    (token: string) => api.apiKeys(token, { storeId: activeStoreId || undefined }),
    [activeStoreId],
  );
  const keys = useApiResource(loadKeys);

  const [name, setName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>(["orders:read", "inventory:read"]);
  const [expiresInDays, setExpiresInDays] = useState("90");
  const [issuedSecret, setIssuedSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | string>("");

  function toggleScope(scope: string) {
    setSelectedScopes((current) =>
      current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope],
    );
  }

  async function handleCopySecret() {
    if (!issuedSecret || typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(issuedSecret);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !activeStoreId || !selectedScopes.length || saving) return;
    setSaving(true);
    setError("");
    setIssuedSecret("");
    setCopied(false);
    try {
      const days = Math.min(365, Math.max(1, Math.round(Number(expiresInDays) || 90)));
      const created = await api.createApiKey(auth.accessToken, {
        storeId: activeStoreId,
        name: name.trim(),
        scopes: selectedScopes,
        expiresInDays: days,
      });
      setIssuedSecret(created.apiKey);
      setName("");
      clearResourceCache("/api-keys");
      keys.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleRotate(id: string) {
    if (!auth?.accessToken || saving) return;
    setSaving(true);
    setError("");
    setIssuedSecret("");
    setCopied(false);
    try {
      const days = Math.min(365, Math.max(1, Math.round(Number(expiresInDays) || 90)));
      const rotated = await api.rotateApiKey(auth.accessToken, id, { expiresInDays: days });
      setIssuedSecret(rotated.apiKey);
      clearResourceCache("/api-keys");
      keys.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleRevoke(id: string) {
    if (!auth?.accessToken || saving) return;
    setSaving(true);
    setError("");
    try {
      await api.revokeApiKey(auth.accessToken, id);
      clearResourceCache("/api-keys");
      keys.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Section
      title={t("apiKeysTitle")}
      aside={<KeyRound size={16} aria-hidden="true" className="text-foreground-muted" />}
    >
      <div className="space-y-4">
        <form onSubmit={handleCreate} className="space-y-3 rounded-lg border border-ui-border bg-surface-muted p-4">
          <div className="grid gap-3 md:grid-cols-[1fr_180px]">
            <Field
              label={t("apiKeyName")}
              required
              placeholder={t("apiKeyNamePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Field
              label={t("apiKeyExpiresInDays")}
              type="number"
              min="1"
              step="1"
              required
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value)}
            />
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-foreground-secondary">{t("apiKeyScopes")}</div>
            <div className="flex flex-wrap gap-3 text-xs">
              {AVAILABLE_SCOPES.map((scope) => (
                <label key={scope} className="flex items-center gap-1.5 font-semibold">
                  <input
                    type="checkbox"
                    checked={selectedScopes.includes(scope)}
                    onChange={() => toggleScope(scope)}
                    className="h-4 w-4 rounded border-control-border"
                  />
                  <span className="font-mono">{scope}</span>
                </label>
              ))}
            </div>
          </div>
          <PageAction type="submit" disabled={saving || !activeStoreId || !selectedScopes.length || !name.trim()}>
            <Plus size={16} aria-hidden="true" /> {t("createApiKey")}
          </PageAction>
        </form>

        {issuedSecret ? (
          <div role="status" className="rounded-md bg-success-surface p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-success">{t("apiKeySecretNotice")}</span>
              <button
                type="button"
                onClick={() => void handleCopySecret()}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-surface px-2 py-1 text-xs font-semibold text-success hover:bg-surface-muted dark:border-emerald-800"
              >
                {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                {copied ? t("copied") : t("copySecret")}
              </button>
            </div>
            <code className="mt-1.5 block break-all font-mono">{issuedSecret}</code>
          </div>
        ) : null}

        <RequestErrorNotice error={error || keys.error} />

        {keys.isLoading && !keys.data ? <LoadingState><TableSkeleton columns={7} rows={3} stackOnMobile /></LoadingState> : null}
        {(keys.data ?? []).length > 0 ? (
          <DataTable
            stackOnMobile
            columns={[
              t("name"),
              t("apiKeyPrefix"),
              t("apiKeyScopes"),
              t("status"),
              t("apiKeyExpiresAt"),
              t("apiKeyLastUsed"),
              t("actions"),
            ]}
            rows={(keys.data ?? []).map((item) => {
              const status = getKeyStatus(item);
              const tone = status === "active" ? "emerald" : status === "expired" ? "amber" : "rose";
              const statusLabel =
                status === "active" ? t("active") : status === "expired" ? t("expired") : t("revoked");
              return [
                <span key="name" className="font-semibold text-foreground">{item.name}</span>,
                <span key="prefix" className="whitespace-nowrap font-mono text-xs">{item.keyPrefix}…</span>,
                <div key="scopes" className="flex flex-wrap gap-1">
                  {item.scopes.map((scope) => (
                    <Badge key={scope} tone="blue">{scope}</Badge>
                  ))}
                </div>,
                <Badge key="status" tone={tone}>{statusLabel}</Badge>,
                <span key="exp" className="whitespace-nowrap text-xs">
                  {item.expiresAt ? formatDateTime(item.expiresAt) : "—"}
                </span>,
                <span key="used" className="whitespace-nowrap text-xs text-foreground-secondary">
                  {item.lastUsedAt ? formatDateTime(item.lastUsedAt) : t("neverUsed")}
                </span>,
                status === "active" ? (
                  <div key="act" className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleRotate(item.id)}
                      className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-primary hover:underline disabled:opacity-50"
                    >
                      <RefreshCw size={12} aria-hidden="true" /> {t("rotateApiKey")}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleRevoke(item.id)}
                      className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-danger hover:underline disabled:opacity-50"
                    >
                      <Trash2 size={14} aria-hidden="true" /> {t("revokeApiKey")}
                    </button>
                  </div>
                ) : (
                  <span key="act" className="text-xs text-foreground-muted">—</span>
                ),
              ];
            })}
          />
        ) : null}
      </div>
    </Section>
  );
}
