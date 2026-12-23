"use client";

import { useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth-provider";
import { TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, type CustomerSegment, type Store } from "@/lib/api";
import { formatCurrency } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { clearResourceCache } from "@/lib/use-api-resource";
import { customerButton, customerField, useCustomerResourceLabels } from "./customer-ui";

export function CustomerSegments({
  segments,
  stores,
  storeId,
  activeId,
  isLoading,
  error,
  onRetry,
  onApply,
  onChanged,
}: {
  segments: CustomerSegment[];
  stores: Store[];
  storeId: string;
  activeId: string;
  isLoading: boolean;
  error: Error | null;
  onRetry: () => void;
  onApply: (id: string) => void;
  onChanged: (deletedId?: string) => void;
}) {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const labels = useCustomerResourceLabels();
  const manager = canManage(auth?.user.role);
  const [editing, setEditing] = useState<CustomerSegment | "new" | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<Error | null>(null);
  const [saved, setSaved] = useState(false);
  const current = editing === "new" ? null : editing;

  function openEditor(segment: CustomerSegment | "new" | null) {
    setEditing(segment);
    setDeleting(null);
    setErrorMessage(null);
    setSaved(false);
  }

  function invalidate(deletedId?: string) {
    clearResourceCache("/customers/segments", "/customers/directory");
    onChanged(deletedId);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || pending) return;
    const data = new FormData(event.currentTarget);
    setPending(true);
    setErrorMessage(null);
    setSaved(false);
    try {
      await api.saveCustomerSegment(
        auth.accessToken,
        {
          ...(current ? {} : { storeId: String(data.get("storeId") ?? "") }),
          name: String(data.get("name") ?? "").trim(),
          minimumPurchases: Number(data.get("minimumPurchases")),
          minimumNetSpend: Number(data.get("minimumNetSpend")),
        },
        current?.id,
      );
      setEditing(null);
      setSaved(true);
      invalidate();
    } catch (failure) {
      setErrorMessage(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
    }
  }

  async function remove(id: string) {
    if (!auth || pending) return;
    setPending(true);
    setErrorMessage(null);
    try {
      await api.deleteCustomerSegment(auth.accessToken, id);
      if (current?.id === id) setEditing(null);
      setDeleting(null);
      invalidate(id);
    } catch (failure) {
      setErrorMessage(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
    }
  }

  return (
    <Section
      title={t("customerSegments")}
      aside={
        manager && !editing ? (
          <PageAction onClick={() => openEditor("new")} disabled={!stores.length || pending}>
            {t("addCustomerSegment")}
          </PageAction>
        ) : null
      }
    >
      <div className="space-y-4">
        {editing ? (
          <form
            key={current?.id ?? "new"}
            aria-label={t(current ? "editCustomerSegment" : "addCustomerSegment")}
            onSubmit={save}
            className="space-y-3 rounded-lg border border-ui-border bg-surface-muted p-4"
            aria-busy={pending}
          >
            <fieldset disabled={pending} className="grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="min-w-0 text-sm font-semibold">
                {t("customerSegmentName")}
                <input
                  name="name"
                  defaultValue={current?.name}
                  maxLength={80}
                  className={customerField}
                  required
                />
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {t("customerStore")}
                <select
                  name="storeId"
                  className={customerField}
                  defaultValue={current?.storeId || storeId || stores[0]?.id}
                  disabled={Boolean(current)}
                  required
                >
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {t("minimumCustomerPurchases")}
                <input
                  type="number"
                  name="minimumPurchases"
                  min="0"
                  max="2147483647"
                  step="1"
                  defaultValue={current?.minimumPurchases ?? 2}
                  className={customerField}
                  required
                />
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {t("minimumCustomerSpend")}
                <input
                  type="number"
                  name="minimumNetSpend"
                  min="0"
                  max="9999999999.99"
                  step="0.01"
                  defaultValue={current ? Number(current.minimumNetSpend) : 0}
                  className={customerField}
                  required
                />
              </label>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <PageAction type="submit" disabled={pending}>
                {t(pending ? "loading" : "saveCustomerSegment")}
              </PageAction>
              <button
                type="button"
                className={customerButton}
                onClick={() => openEditor(null)}
                disabled={pending}
              >
                {t("cancel")}
              </button>
            </div>
          </form>
        ) : null}
        <RequestErrorNotice error={errorMessage} />
        {saved ? (
          <p role="status" className="text-sm font-semibold text-success">
            {t("customerSegmentSaved")}
          </p>
        ) : null}
        <ResourceState
          skeleton={<TableSkeleton columns={5} rows={3} stackOnMobile />}
          {...labels}
          isLoading={isLoading}
          error={error}
          isEmpty={!segments.length}
          emptyTitle={t("noSegments")}
          emptyDescription={t("noSegmentsDescription")}
          onRetry={onRetry}
        >
          <DataTable
            stackOnMobile
            columns={[
              t("customerSegment"),
              t("customerStore"),
              t("minimumCustomerPurchases"),
              t("minimumCustomerSpend"),
              t("actions"),
            ]}
            rows={segments.map((segment) => [
              <strong key="name">{segment.name}</strong>,
              segment.store?.name ?? "—",
              segment.minimumPurchases,
              formatCurrency(segment.minimumNetSpend),
              <div key="actions" className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={customerButton}
                  aria-label={`${t("applyCustomerSegment")} ${segment.name}`}
                  aria-pressed={activeId === segment.id}
                  onClick={() => onApply(segment.id)}
                >
                  {t("applyCustomerSegment")}
                </button>
                {manager ? (
                  deleting === segment.id ? (
                    <>
                      <button
                        type="button"
                        className={`${customerButton} text-danger`}
                        onClick={() => void remove(segment.id)}
                        disabled={pending}
                      >
                        {t("deleteCustomerSegment")}
                      </button>
                      <button
                        type="button"
                        className={customerButton}
                        onClick={() => setDeleting(null)}
                        disabled={pending}
                      >
                        {t("cancel")}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={customerButton}
                        aria-label={`${t("editCustomerSegment")} ${segment.name}`}
                        onClick={() => openEditor(segment)}
                        disabled={pending}
                      >
                        {t("edit")}
                      </button>
                      <button
                        type="button"
                        className={`${customerButton} text-danger`}
                        aria-label={`${t("deleteCustomerSegment")} ${segment.name}`}
                        onClick={() => {
                          setDeleting(segment.id);
                          setSaved(false);
                          setErrorMessage(null);
                        }}
                        disabled={pending}
                      >
                        {t("delete")}
                      </button>
                    </>
                  )
                ) : null}
              </div>,
            ])}
          />
        </ResourceState>
      </div>
    </Section>
  );
}
