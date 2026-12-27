"use client";

import { Archive, ArchiveRestore, Building2, MapPin, Pencil, Plus } from "lucide-react";
import { FormEvent, useCallback, useRef, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { TableSkeleton } from "@/components/skeleton";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ApiError } from "@/lib/api";
import { Badge, DataTable, EmptyState, PageAction, Section, StatCard } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { api } from "@/lib/api";
import type { Branch, Store } from "@/lib/api";
import { activeBranchCount } from "@/lib/dashboard-data";
import { roleLabels } from "@/lib/i18n";
import { canDeleteOwnerOnly, canManage } from "@/lib/roles";
import { focusFormField } from "@/lib/focus-form-field";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

type StoresPayload = {
  stores: Store[];
  branches: Branch[];
};

const rowAction = "inline-flex items-center gap-1 font-semibold text-foreground-secondary hover:text-foreground disabled:opacity-50";
const emptyForm = { name: "", code: "", address: "" };

export default function StoresPage() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const canEdit = canManage(auth?.user.role);
  const canCreateStore = canDeleteOwnerOnly(auth?.user.role);
  const canArchive = canDeleteOwnerOnly(auth?.user.role);
  const loadStores = useCallback(async (token: string): Promise<StoresPayload> => {
    const [stores, branches] = await Promise.all([api.stores(token), api.branches(token)]);
    return { stores, branches };
  }, []);
  const { data, error, isLoading, reload } = useApiResource(loadStores, "dashboard:stores");
  const stores = data?.stores ?? [];
  const branches = data?.branches ?? [];
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [isSaving, setIsSaving] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);

  function editBranch(branch: Branch | null) {
    setEditingId(branch?.id ?? null);
    setForm(branch ? { name: branch.name, code: branch.code ?? "", address: branch.address ?? "" } : emptyForm);
    setActionError("");
    if (branch) focusFormField(firstField.current);
  }

  async function saveBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || !stores[0]) {
      setActionError(t("requestFailed"));
      return;
    }

    setActionError("");
    setIsSaving(true);

    try {
      const [name, code, address] = [form.name, form.code, form.address].map((value) => value.trim());
      if (editingId) {
        await api.updateBranch(auth.accessToken, editingId, { name, code: code || null, address: address || null });
      } else {
        await api.createBranch(auth.accessToken, {
          name,
          code: code || undefined,
          address: address || undefined,
          storeId: stores[0].id,
        });
      }
      editBranch(null);
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSaving(false);
    }
  }

  async function setArchived(id: string, archived: boolean) {
    if (!auth?.accessToken) return;
    setActionError("");
    try {
      await (archived ? api.archiveBranch : api.restoreBranch)(auth.accessToken, id);
      if (id === editingId) editBranch(null);
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    }
  }

  return (
    <DashboardShell
      title={t("stores")}
      description={t("storesDescription")}
      action={canEdit ? <PageAction onClick={() => { editBranch(null); focusFormField(firstField.current); }}><Plus size={16} /> {t("addBranch")}</PageAction> : null}
    >
      <div className="grid gap-4 md:grid-cols-3">
        <StatCard label={t("stores")} value={isLoading && !data ? null : String(stores.length)} change={canCreateStore ? t("management") : t("readOnly")} tone="blue" />
        <StatCard label={t("branch")} value={isLoading && !data ? null : String(activeBranchCount(stores, branches))} change={t("active")} tone="emerald" />
        <StatCard label={t("management")} value={canEdit ? t("active") : t("readOnly")} change={t(roleLabels[auth?.user.role ?? "STAFF"])} tone="amber" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_360px]">
        <Section title={t("branchDirectory")} aside={<MapPin size={16} className="text-foreground-muted" />}>
          <ResourceState
            skeleton={<TableSkeleton columns={6} />}
            isLoading={isLoading}
            error={error}
            isEmpty={!branches.length}
            emptyTitle={t("empty")}
            emptyDescription={t("emptyDescription")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("forbiddenDescription")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={reload}
          >
            <DataTable
              columns={[t("branch"), t("code"), t("stores"), t("address"), t("status"), ...(canEdit ? [t("actions")] : [])]}
              rows={branches.map((branch) => [
                <span key="name" className="font-semibold text-foreground">{branch.name}</span>,
                branch.code ?? "-",
                branch.store?.name ?? "-",
                branch.address ?? "-",
                <Badge key="status" tone={branch.archivedAt ? "slate" : "emerald"}>{branch.archivedAt ? t("archived") : t("active")}</Badge>,
                ...(canEdit ? [
                  <div key="actions" className="flex flex-wrap gap-3">
                    {branch.archivedAt ? null : (
                      <button type="button" disabled={isSaving} onClick={() => editBranch(branch)} className={rowAction}>
                        <Pencil size={14} aria-hidden="true" /> {t("edit")}
                      </button>
                    )}
                    {canArchive ? (
                      <button type="button" disabled={isSaving} onClick={() => setArchived(branch.id, !branch.archivedAt)} className={rowAction}>
                        {branch.archivedAt ? <ArchiveRestore size={14} aria-hidden="true" /> : <Archive size={14} aria-hidden="true" />}
                        {t(branch.archivedAt ? "restore" : "archive")}
                      </button>
                    ) : null}
                  </div>,
                ] : []),
              ])}
            />
          </ResourceState>
        </Section>

        {canEdit ? (
          <Section title={t(editingId ? "editBranch" : "storeProfile")} aside={<Building2 size={16} className="text-foreground-muted" />}>
            <form onSubmit={saveBranch} className="space-y-4">
              <label className="block text-sm font-semibold text-foreground-secondary">{t("branch")}<input ref={firstField} required value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" /></label>
              <label className="block text-sm font-semibold text-foreground-secondary">{t("code")}<input value={form.code} onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))} className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" /></label>
              <label className="block text-sm font-semibold text-foreground-secondary">{t("address")}<input value={form.address} onChange={(event) => setForm((current) => ({ ...current, address: event.target.value }))} className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground" /></label>
              <RequestErrorNotice error={actionError} />
              <button type="submit" disabled={isSaving || !stores.length} className="ui-primary-depth h-10 w-full rounded-md bg-primary text-sm font-bold text-primary-foreground transition enabled:hover:bg-primary-hover disabled:opacity-60">{t(isSaving ? "loading" : editingId ? "saveChanges" : "saveLocation")}</button>
              {editingId ? <button type="button" disabled={isSaving} onClick={() => editBranch(null)} className="h-10 w-full rounded-md border border-ui-border bg-surface text-sm font-semibold text-foreground-secondary hover:bg-surface-muted">{t("cancel")}</button> : null}
            </form>
          </Section>
        ) : (
          <Section title={t("storeProfile")}>
            <EmptyState title={t("readOnly")} description={t("forbiddenDescription")} />
          </Section>
        )}
      </div>
    </DashboardShell>
  );
}
