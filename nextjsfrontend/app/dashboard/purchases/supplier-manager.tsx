"use client";

import { useState, type FormEvent } from "react";
import { FormSkeleton, TableSkeleton } from "@/components/skeleton";
import { usePreferences } from "@/components/app-preferences-provider";
import { useAuth } from "@/components/auth-provider";
import { Badge, DataTable, PageAction, Section } from "@/components/dashboard-ui";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ResourceState } from "@/components/resource-state";
import { api, type Supplier } from "@/lib/api";
import { canAdminUsers } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { purchaseFieldClass, purchaseSecondaryButton, usePurchasingResourceLabels } from "./purchasing-ui";

export function SupplierManager() {
  const { t } = usePreferences();
  const labels = usePurchasingResourceLabels();
  const { auth } = useAuth();
  const stores = useApiResource(api.stores);
  const suppliers = useApiResource(api.suppliers);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [saved, setSaved] = useState(false);
  const [archivedNotice, setArchivedNotice] = useState<"supplierArchived" | "supplierRestored" | null>(null);
  const [formRevision, setFormRevision] = useState(0);
  const storeNames = new Map(stores.data?.map((store) => [store.id, store.name]));
  const isOwner = canAdminUsers(auth?.user.role);

  function selectSupplier(supplier: Supplier | null) {
    setEditing(supplier);
    setError(null);
    setSaved(false);
    setArchivedNotice(null);
    setFormRevision((revision) => revision + 1);
  }

  async function setArchived(supplier: Supplier, archived: boolean) {
    if (!auth || pending) return;
    setPending(true);
    setError(null);
    setSaved(false);
    setArchivedNotice(null);
    try {
      await (archived ? api.archiveSupplier : api.restoreSupplier)(auth.accessToken, supplier.id);
      clearResourceCache("/suppliers", "/activity");
      if (editing?.id === supplier.id) setEditing(null);
      suppliers.reload();
      setArchivedNotice(archived ? "supplierArchived" : "supplierRestored");
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || pending) return;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setSaved(false);
    setError(null);
    try {
      await api.saveSupplier(
        auth.accessToken,
        {
          storeId: editing?.storeId ?? String(fields.get("storeId") ?? ""),
          name: String(fields.get("name") ?? "").trim(),
          email: String(fields.get("email") ?? "").trim() || null,
          phone: String(fields.get("phone") ?? "").trim() || null,
          leadTimeDays: Number(fields.get("leadTimeDays") ?? 3),
          minimumOrderUnits: Number(fields.get("minimumOrderUnits") ?? 1),
          packSize: Number(fields.get("packSize") ?? 1),
        },
        editing?.id,
      );
      clearResourceCache("/suppliers");
      suppliers.reload();
      selectSupplier(null);
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]">
      <Section title={t("manageSuppliers")}>
        <ResourceState
          skeleton={<TableSkeleton columns={6} stackOnMobile />}
          {...labels}
          isLoading={suppliers.isLoading || stores.isLoading}
          error={suppliers.error ?? stores.error}
          isEmpty={!suppliers.data?.length}
          emptyTitle={t("noSuppliers")}
          emptyDescription={t("noSuppliersDescription")}
          onRetry={suppliers.error ? suppliers.reload : stores.reload}
        >
          <DataTable
            stackOnMobile
            columns={[t("supplier"), t("stores"), t("leadTimeDays"), t("email"), t("phone"), t("actions")]}
            rows={(suppliers.data ?? []).map((supplier) => [
              <div key="name" className="flex flex-wrap items-center gap-2">
                <span>{supplier.name}</span>
                {supplier.archivedAt ? <Badge tone="slate">{t("archived")}</Badge> : null}
              </div>,
              storeNames.get(supplier.storeId) ?? "—",
              `${supplier.leadTimeDays ?? 3}d`,
              supplier.email ?? "—",
              supplier.phone ?? "—",
              <div key="actions" className="flex flex-wrap gap-2">
                {!supplier.archivedAt ? (
                  <button
                    type="button"
                    className={purchaseSecondaryButton}
                    disabled={pending}
                    onClick={() => selectSupplier(supplier)}
                  >
                    {t("edit")}
                  </button>
                ) : null}
                {isOwner && !supplier.archivedAt ? (
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center justify-center rounded-md border border-rose-200 bg-surface px-3 text-sm font-semibold text-danger shadow-ui-control hover:bg-danger-surface disabled:opacity-50 dark:border-rose-900"
                    disabled={pending}
                    onClick={() => void setArchived(supplier, true)}
                  >
                    {t("archiveSupplier")}
                  </button>
                ) : null}
                {isOwner && supplier.archivedAt ? (
                  <button
                    type="button"
                    className={purchaseSecondaryButton}
                    disabled={pending}
                    onClick={() => void setArchived(supplier, false)}
                  >
                    {t("restore")}
                  </button>
                ) : null}
              </div>,
            ])}
          />
          {archivedNotice ? (
            <p role="status" className="mt-3 text-sm font-semibold text-success">
              {t(archivedNotice)}
            </p>
          ) : null}
        </ResourceState>
      </Section>
      <Section title={t(editing ? "editSupplier" : "addSupplier")}>
        <ResourceState
          skeleton={<FormSkeleton fields={5} />}
          {...labels}
          isLoading={stores.isLoading}
          error={stores.error}
          isEmpty={!stores.data?.length}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
          onRetry={stores.reload}
        >
          <form key={formRevision} onSubmit={save} className="space-y-4" aria-busy={pending}>
            <fieldset disabled={pending} className="min-w-0 space-y-4">
              <label className="block text-sm font-semibold">
                {t("stores")}
                <select
                  name="storeId"
                  className={purchaseFieldClass}
                  defaultValue={editing?.storeId ?? ""}
                  disabled={Boolean(editing)}
                  required
                >
                  <option value="">{t("selectSupplierStore")}</option>
                  {stores.data?.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-semibold">
                {t("supplierName")}
                <input
                  name="name"
                  className={purchaseFieldClass}
                  defaultValue={editing?.name ?? ""}
                  maxLength={150}
                  required
                />
              </label>
              <label className="block text-sm font-semibold">
                {t("email")}
                <input
                  type="email"
                  name="email"
                  className={purchaseFieldClass}
                  defaultValue={editing?.email ?? ""}
                  maxLength={254}
                />
              </label>
              <label className="block text-sm font-semibold">
                {t("phone")}
                <input
                  type="tel"
                  name="phone"
                  className={purchaseFieldClass}
                  defaultValue={editing?.phone ?? ""}
                  maxLength={50}
                />
              </label>
              <label className="block text-sm font-semibold">
                {t("leadTimeDays")}
                <input
                  type="number"
                  name="leadTimeDays"
                  min={0}
                  max={365}
                  step={1}
                  className={purchaseFieldClass}
                  defaultValue={editing?.leadTimeDays ?? 3}
                />
              </label>
              {(["minimumOrderUnits", "packSize"] as const).map((key, i) => (
                <label key={key} className="block text-sm font-semibold">
                  {t(i === 0 ? "scMoq" : "scPack")}
                  <input type="number" name={key} required min={1} max={1000000} step={1}
                    className={purchaseFieldClass} defaultValue={editing?.[key] ?? 1} />
                </label>
              ))}
            </fieldset>
            <RequestErrorNotice error={error} />
            {saved ? (
              <p role="status" className="text-sm font-semibold text-success">
                {t("supplierSaved")}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <PageAction type="submit" disabled={pending}>
                {t(pending ? "purchaseSaving" : "saveChanges")}
              </PageAction>
              {editing ? (
                <button
                  type="button"
                  className={purchaseSecondaryButton}
                  onClick={() => selectSupplier(null)}
                  disabled={pending}
                >
                  {t("cancel")}
                </button>
              ) : null}
            </div>
          </form>
        </ResourceState>
      </Section>
    </div>
  );
}
