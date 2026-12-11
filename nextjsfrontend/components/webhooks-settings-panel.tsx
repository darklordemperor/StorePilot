"use client";

import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { Badge, DataTable, Field, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError, type WebhookDelivery } from "@/lib/api";
import { formatDateTime } from "@/lib/dashboard-data";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

const DEFAULT_EVENTS = ["SALE_COMPLETED", "CASH_SHIFT_CLOSED", "LOW_STOCK"];

export function WebhooksSettingsPanel() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();

  const loadEndpoints = useCallback(
    (token: string) => api.webhooks(token, { storeId: activeStoreId || undefined }),
    [activeStoreId],
  );
  const endpoints = useApiResource(loadEndpoints);

  const [url, setUrl] = useState("");
  const [selectedEvents, setSelectedEvents] = useState<string[]>(DEFAULT_EVENTS);
  const [createdSecret, setCreatedSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | string>("");
  const [deliveries, setDeliveries] = useState<{ endpointId: string; rows: WebhookDelivery[] } | null>(null);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !activeStoreId || !selectedEvents.length || saving) return;
    setSaving(true);
    setError("");
    setCreatedSecret("");
    try {
      const created = await api.createWebhook(auth.accessToken, {
        storeId: activeStoreId,
        url: url.trim(),
        events: selectedEvents,
      });
      setCreatedSecret(created.secret);
      setUrl("");
      clearResourceCache("/webhooks");
      endpoints.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!auth?.accessToken || saving) return;
    setSaving(true);
    setError("");
    try {
      await api.deleteWebhook(auth.accessToken, id);
      clearResourceCache("/webhooks");
      endpoints.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function loadDeliveries(id: string) {
    if (!auth?.accessToken) return;
    try {
      const rows = await api.webhookDeliveries(auth.accessToken, id);
      setDeliveries({ endpointId: id, rows });
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    }
  }

  async function handleRetry(deliveryId: string, endpointId: string) {
    if (!auth?.accessToken) return;
    try {
      await api.retryWebhookDelivery(auth.accessToken, deliveryId);
      await loadDeliveries(endpointId);
    } catch (err) {
      setError(err instanceof ApiError ? err : t("requestFailed"));
    }
  }

  function toggleEvent(ev: string) {
    setSelectedEvents((current) =>
      current.includes(ev) ? current.filter((item) => item !== ev) : [...current, ev],
    );
  }

  return (
    <Section title={t("webhooksTitle")}>
      <div className="space-y-4">
        <form onSubmit={handleCreate} className="space-y-3 rounded-lg border border-ui-border bg-surface-muted p-4">
          <Field
            label="Webhook URL"
            type="url"
            required
            placeholder="https://example.com/webhooks/storepilot"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <div className="flex flex-wrap gap-3 text-xs">
            {DEFAULT_EVENTS.map((ev) => (
              <label key={ev} className="flex items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  checked={selectedEvents.includes(ev)}
                  onChange={() => toggleEvent(ev)}
                  className="h-4 w-4 rounded border-control-border"
                />
                {ev}
              </label>
            ))}
          </div>
          <PageAction type="submit" disabled={saving || !activeStoreId || !selectedEvents.length}>
            <Plus size={16} aria-hidden="true" /> {t("addWebhook")}
          </PageAction>
        </form>

        {createdSecret ? (
          <div role="status" className="rounded-md bg-success-surface p-3 text-xs">
            <div className="font-bold text-success">{t("webhookSecretNotice")}</div>
            <code className="mt-1 block break-all font-mono">{createdSecret}</code>
          </div>
        ) : null}

        <RequestErrorNotice error={error} />

        {(endpoints.data ?? []).length > 0 ? (
          <DataTable
            stackOnMobile
            columns={["URL", "Events", t("status"), t("actions")]}
            rows={(endpoints.data ?? []).map((ep) => [
              <span key="url" className="break-all font-mono text-xs">{ep.url}</span>,
              <div key="ev" className="flex flex-wrap gap-1">
                {ep.events.map((ev) => <Badge key={ev} tone="blue">{ev}</Badge>)}
              </div>,
              <Badge key="st" tone={ep.isActive ? "emerald" : "slate"}>{ep.isActive ? t("active") : t("inactive")}</Badge>,
              <div key="act" className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => loadDeliveries(ep.id)}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  {t("webhookDeliveries")}
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(ep.id)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-danger hover:underline"
                >
                  <Trash2 size={14} aria-hidden="true" /> {t("delete")}
                </button>
              </div>,
            ])}
          />
        ) : null}

        {deliveries ? (
          <div className="rounded-lg border border-ui-border p-3">
            <h3 className="mb-2 text-sm font-bold">{t("webhookDeliveries")}</h3>
            {deliveries.rows.length ? (
              <DataTable
                columns={[t("time"), "Event", t("status"), "Attempts", t("actions")]}
                rows={deliveries.rows.map((d) => [
                  formatDateTime(d.createdAt),
                  d.event,
                  <Badge key="st" tone={d.success ? "emerald" : "rose"}>{d.statusCode ?? "ERR"}</Badge>,
                  d.attempts,
                  <button
                    key="retry"
                    type="button"
                    onClick={() => handleRetry(d.id, deliveries.endpointId)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                  >
                    <RefreshCw size={12} aria-hidden="true" /> {t("retry")}
                  </button>,
                ])}
              />
            ) : (
              <p className="text-xs text-foreground-secondary">{t("empty")}</p>
            )}
          </div>
        ) : null}
      </div>
    </Section>
  );
}
