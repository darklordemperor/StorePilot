"use client";

import { Download, Pencil, Plus, Trash2, Users } from "lucide-react";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { DataTable, EmptyState, PageAction, Section, StatCard } from "@/components/dashboard-ui";
import { FormSkeleton, TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, type CustomerDirectory } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { formatCurrency } from "@/lib/dashboard-data";
import { canManage } from "@/lib/roles";
import { focusFormField } from "@/lib/focus-form-field";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { CustomerPurchasePanel } from "./customer-purchase-panel";
import { CustomerSegments } from "./customer-segments";
import { CustomerCsvImport } from "./customer-csv-import";
import { customerButton, customerField, useCustomerResourceLabels } from "./customer-ui";

const pageSize = 20;

export default function CustomersPage() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId } = useStoreContext();
  const labels = useCustomerResourceLabels();
  const canEdit = canManage(auth?.user.role);
  const canDelete = auth?.user.role === "OWNER";
  const stores = useApiResource(api.stores);
  const segments = useApiResource(api.customerSegments);
  const [search, setSearch] = useState("");
  const [storeId, setStoreId] = useState("");
  const [segmentId, setSegmentId] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(null);
  const [editing, setEditing] = useState<CustomerDirectory["items"][number] | null>(null);
  const [actionError, setActionError] = useState<Error | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const directoryHeading = useRef<HTMLDivElement>(null);
  const effectiveStoreId = storeId || activeStoreId;
  const loadDirectory = useCallback(
    (token: string) =>
      api.customerDirectory(token, { search, storeId: effectiveStoreId, segmentId, limit: pageSize, offset: page * pageSize }),
    [search, effectiveStoreId, segmentId, page],
  );
  const directory = useApiResource(loadDirectory);
  const noNumber = directory.isLoading ? null : "—";
  const customerStores = stores.data ?? [];
  const groups = segments.data ?? [];
  const topCustomer = directory.data?.topCustomer;

  function applySegment(id: string, showDirectory = false) {
    const group = groups.find((item) => item.id === id);
    if (group && group.storeId !== storeId) setStoreId(group.storeId);
    setSegmentId(id);
    setPage(0);
    if (showDirectory) {
      directoryHeading.current?.focus({ preventScroll: true });
      directoryHeading.current?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }

  function segmentsChanged(deletedId?: string) {
    segments.reload();
    if (deletedId && deletedId === segmentId) applySegment("");
    else if (segmentId) {
      setPage(0);
      directory.reload();
    }
  }

  async function saveCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || isSaving) return;
    const fields = new FormData(event.currentTarget);
    const form = event.currentTarget;
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    setActionError(null);
    setIsSaving(true);
    try {
      const [name, email, phone, address] = ["name", "email", "phone", "address"].map(text);
      if (editing) {
        await api.updateCustomer(auth.accessToken, editing.id, {
          name,
          email: email || null,
          phone: phone || null,
          address: address || null,
        });
        setEditing(null);
      } else {
        await api.createCustomer(auth.accessToken, {
          name,
          email: email || undefined,
          phone: phone || undefined,
          address: address || undefined,
          storeId: text("storeId"),
        });
        form.reset();
        setPage(0);
      }
      clearResourceCache("/customers");
      directory.reload();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteCustomer(id: string) {
    if (!auth || isSaving) return;
    setActionError(null);
    setIsSaving(true);
    try {
      await api.deleteCustomer(auth.accessToken, id);
      if (editing?.id === id) setEditing(null);
      clearResourceCache("/customers");
      setPage(0);
      directory.reload();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure : new Error(t("requestFailed")));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <DashboardShell
      title={t("customers")}
      description={t("customersDescription")}
      action={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={customerButton}
            disabled={!directory.data?.items.length}
            onClick={() =>
              downloadCsv("storepilot-customers.csv", [
                ["Name", "Email", "Phone", "Store", "Completed Purchases", "Net Spend"],
                ...(directory.data?.items ?? []).map((item) => [
                  item.name,
                  item.email ?? "",
                  item.phone ?? "",
                  item.storeName,
                  item.purchases,
                  item.netSpend,
                ]),
              ])
            }
          >
            <Download size={16} aria-hidden="true" /> {t("exportCsv")}
          </button>
          {canEdit ? (
            <PageAction
              onClick={() => {
                setEditing(null);
                // The empty form is there only after the next render.
                setTimeout(() => focusFormField(firstField.current));
              }}
              disabled={!customerStores.length}>
              <Plus size={16} aria-hidden="true" />
              {t("addCustomer")}
            </PageAction>
          ) : null}
        </div>
      }
    >
      <div className="grid gap-4 md:grid-cols-3">
        <StatCard
          label={t("customers")}
          value={directory.data ? String(directory.data.total) : noNumber}
          change={t("active")}
          tone="emerald"
        />
        <StatCard
          label={t("customerPurchaseCount")}
          value={directory.data ? String(directory.data.purchases) : noNumber}
          change={t("completed")}
          tone="blue"
        />
        <StatCard
          label={t("topAccount")}
          value={topCustomer?.name ?? noNumber}
          change={topCustomer ? formatCurrency(topCustomer.netSpend) : "—"}
          tone="amber"
        />
      </div>

      <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div ref={directoryHeading} tabIndex={-1} className="min-w-0 scroll-mt-52 lg:scroll-mt-24">
          <Section
            title={t("customerList")}
            aside={<Users size={16} className="text-foreground-muted" aria-hidden="true" />}
          >
            <div className="mb-4 grid gap-3 sm:grid-cols-2">
              <form
                role="search"
                className="min-w-0 sm:col-span-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setSearch(String(new FormData(event.currentTarget).get("search") ?? "").trim());
                  setPage(0);
                }}
              >
                <label htmlFor="customer-search" className="block text-sm font-semibold">
                  {t("customerSearch")}
                </label>
                <div className="mt-1 flex gap-2">
                  <input
                    id="customer-search"
                    type="search"
                    name="search"
                    className={`${customerField} mt-0`}
                  />
                  <button className={customerButton} type="submit">
                    {t("customerSearchAction")}
                  </button>
                </div>
              </form>
              <label className="min-w-0 text-sm font-semibold">
                {t("customerStore")}
                <select
                  className={customerField}
                  value={storeId}
                  onChange={(event) => {
                    setStoreId(event.target.value);
                    setSegmentId("");
                    setPage(0);
                  }}
                >
                  <option value="">{t("allCustomerStores")}</option>
                  {customerStores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 text-sm font-semibold">
                {t("customerSegment")}
                <select
                  className={customerField}
                  value={segmentId}
                  disabled={segments.isLoading || Boolean(segments.error)}
                  onChange={(event) => applySegment(event.target.value)}
                >
                  <option value="">{t("allCustomerSegments")}</option>
                  {groups
                    .filter((group) => !storeId || group.storeId === storeId)
                    .map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                        {storeId ? "" : ` · ${group.store?.name ?? ""}`}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <RequestErrorNotice error={actionError} className="mb-3 text-sm text-danger" />
            <ResourceState
              skeleton={<TableSkeleton columns={5} stackOnMobile />}
              {...labels}
              isLoading={directory.isLoading}
              error={directory.error}
              isEmpty={!directory.data?.items.length}
              emptyTitle={t("customerNoMatches")}
              emptyDescription={t("customerNoMatchesDescription")}
              onRetry={directory.reload}
            >
              <div className="[&_td]:px-2.5 [&_th]:px-2.5">
              <DataTable
                stackOnMobile
                columns={[
                  t("customer"),
                  t("customerContact"),
                  t("customerPurchaseCount"),
                  t("customerNetSpend"),
                  t("actions"),
                ]}
                rows={(directory.data?.items ?? []).map((customer) => [
                  <div key="customer" className="min-w-0 break-words">
                    <strong>{customer.name}</strong>
                    <p className="mt-0.5 text-xs text-foreground-secondary">{customer.storeName}</p>
                  </div>,
                  <div key="contact" className="min-w-0 break-all space-y-1 text-xs text-foreground-secondary">
                    {customer.email ? <p>{customer.email}</p> : null}
                    {customer.phone ? <p>{customer.phone}</p> : null}
                    {!customer.email && !customer.phone ? "—" : null}
                  </div>,
                  customer.purchases,
                  formatCurrency(customer.netSpend),
                  <div key="actions" className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      id={`purchase-history-${customer.id}`}
                      className={customerButton}
                      aria-haspopup="dialog"
                      aria-label={`${t("customerPurchaseHistory")} ${customer.name}`}
                      onClick={() => setSelected(customer)}
                    >
                      {t("customerPurchaseHistory")}
                    </button>
                    {canEdit ? (
                      <button
                        type="button"
                        disabled={isSaving}
                        aria-label={`${t("edit")} ${customer.name}`}
                        onClick={() => {
                          setActionError(null);
                          setEditing(customer);
                        }}
                        className="inline-flex min-h-11 items-center gap-1 font-semibold text-foreground-secondary hover:underline"
                      >
                        <Pencil size={14} aria-hidden="true" />
                        {t("edit")}
                      </button>
                    ) : null}
                    {canDelete ? (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void deleteCustomer(customer.id)}
                        className="inline-flex min-h-11 items-center gap-1 font-semibold text-danger hover:underline"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        {t("delete")}
                      </button>
                    ) : null}
                  </div>,
                ])}
              />
              </div>
            </ResourceState>
            {page > 0 || (directory.data?.total ?? 0) > pageSize ? (
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  className={customerButton}
                  disabled={page === 0 || directory.isLoading}
                  onClick={() => setPage((current) => current - 1)}
                >
                  {t("previousPage")}
                </button>
                <button
                  type="button"
                  className={customerButton}
                  disabled={directory.isLoading || (page + 1) * pageSize >= (directory.data?.total ?? 0)}
                  onClick={() => setPage((current) => current + 1)}
                >
                  {t("nextPage")}
                </button>
              </div>
            ) : null}
          </Section>
        </div>

        <Section title={t(editing ? "editCustomer" : "customerProfile")}>
          {canEdit ? (
            <ResourceState
              skeleton={<FormSkeleton fields={5} />}
              {...labels}
              isLoading={stores.isLoading}
              error={stores.error}
              isEmpty={!customerStores.length}
              emptyTitle={t("empty")}
              emptyDescription={t("emptyDescription")}
              onRetry={stores.reload}
            >
              <form key={editing?.id ?? "new"} onSubmit={saveCustomer} className="space-y-4" aria-busy={isSaving}>
                <fieldset disabled={isSaving} className="min-w-0 space-y-4">
                  <label className="block text-sm font-semibold">
                    {t("name")}
                    <input ref={firstField} name="name" required autoFocus={Boolean(editing)} defaultValue={editing?.name} className={customerField} />
                  </label>
                  <label className="block text-sm font-semibold">
                    {t("customerStore")}
                    <select
                      name="storeId"
                      defaultValue={editing?.storeId ?? customerStores[0]?.id}
                      disabled={Boolean(editing)}
                      className={customerField}
                      required
                    >
                      {customerStores.map((store) => (
                        <option key={store.id} value={store.id}>
                          {store.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm font-semibold">
                    {t("email")}
                    <input type="email" name="email" defaultValue={editing?.email ?? ""} className={customerField} />
                  </label>
                  <label className="block text-sm font-semibold">
                    {t("phone")}
                    <input type="tel" name="phone" defaultValue={editing?.phone ?? ""} className={customerField} />
                  </label>
                  <label className="block text-sm font-semibold">
                    {t("address")}
                    <input name="address" defaultValue={editing?.address ?? ""} className={customerField} />
                  </label>
                </fieldset>
                <PageAction type="submit" disabled={isSaving}>
                  {t(isSaving ? "loading" : editing ? "saveChanges" : "saveCustomer")}
                </PageAction>
                {editing ? (
                  <button type="button" disabled={isSaving} onClick={() => setEditing(null)} className={`${customerButton} ml-2`}>
                    {t("cancel")}
                  </button>
                ) : null}
              </form>
            </ResourceState>
          ) : (
            <EmptyState title={t("readOnly")} description={t("forbiddenDescription")} />
          )}
        </Section>
      </div>

      {canEdit && auth && (effectiveStoreId || customerStores[0]?.id) ? (
        <div className="mt-6">
          <CustomerCsvImport
            accessToken={auth.accessToken}
            storeId={effectiveStoreId || customerStores[0].id}
            onImported={() => {
              setPage(0);
              directory.reload();
            }}
          />
        </div>
      ) : null}

      <div className="mt-6">
        <CustomerSegments
          segments={groups}
          stores={customerStores}
          storeId={storeId}
          activeId={segmentId}
          isLoading={segments.isLoading}
          error={segments.error}
          onRetry={segments.reload}
          onApply={(id) => applySegment(id === segmentId ? "" : id, true)}
          onChanged={segmentsChanged}
        />
      </div>
      {selected ? (
        <CustomerPurchasePanel
          key={selected.id}
          customer={selected}
          onClose={() => {
            setSelected(null);
            document.getElementById(`purchase-history-${selected.id}`)?.focus();
          }}
        />
      ) : null}
    </DashboardShell>
  );
}
