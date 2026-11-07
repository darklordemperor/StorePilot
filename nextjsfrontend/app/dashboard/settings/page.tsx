"use client";

import { ShieldCheck, UserCog } from "lucide-react";
import { useCallback, useState } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { Badge, DataTable, Field, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { api, ApiError } from "@/lib/api";
import type { Store } from "@/lib/api";
import type { AuthUser, Role } from "@/lib/auth";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

type SettingsPayload = {
  users: AuthUser[];
  stores: Store[];
};

export default function SettingsPage() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const canManageStores = auth?.user.role === "OWNER" || auth?.user.role === "MANAGER";

  const loadSettings = useCallback(async (token: string): Promise<SettingsPayload> => {
    const [users, stores] = await Promise.all([
      api.users(token),
      api.stores(token),
    ]);
    return { users, stores };
  }, []);

  const { data, error, isLoading, reload } = useApiResource<SettingsPayload>(
    loadSettings,
    "dashboard:settings",
  );

  const users = data?.users ?? [];
  const stores = data?.stores ?? [];
  const primaryStore = stores[0];

  const [businessName, setBusinessName] = useState<string | null>(null);
  const [storeCode, setStoreCode] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [currency, setCurrency] = useState("USD");
  const [timezone, setTimezone] = useState("Asia/Bangkok");
  const [actionError, setActionError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const currentBusinessName = businessName ?? primaryStore?.name ?? "";
  const currentStoreCode = storeCode ?? primaryStore?.code ?? "";
  const currentDescription = description ?? primaryStore?.description ?? "";

  async function saveBusinessProfile() {
    if (!auth?.accessToken || !primaryStore) return;
    setIsSaving(true);
    setActionError("");
    setSuccessMessage("");

    try {
      await api.updateStore(auth.accessToken, primaryStore.id, {
        name: currentBusinessName.trim() || primaryStore.name,
        code: currentStoreCode.trim() || undefined,
        description: currentDescription.trim() || undefined,
      });
      clearResourceCache("dashboard:");
      setSuccessMessage(t("saveSuccess"));
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : t("requestFailed"));
    } finally {
      setIsSaving(false);
    }
  }

  async function updateUser(id: string, input: { role?: Role; isBanned?: boolean }) {
    if (!auth?.accessToken) return;
    setActionError("");
    setSuccessMessage("");
    try {
      await api.updateUser(auth.accessToken, id, input);
      clearResourceCache("dashboard:");
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : t("requestFailed"));
    }
  }

  async function deleteUser(id: string) {
    if (!auth?.accessToken) return;
    setActionError("");
    setSuccessMessage("");
    try {
      await api.deleteUser(auth.accessToken, id);
      clearResourceCache("dashboard:");
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : t("requestFailed"));
    }
  }

  return (
    <DashboardShell
      title={t("settings")}
      description={t("settingsDescription")}
      action={
        canManageStores ? (
          <PageAction onClick={saveBusinessProfile} disabled={isSaving || !primaryStore}>
            {isSaving ? t("loading") : t("saveChanges")}
          </PageAction>
        ) : null
      }
    >
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title={t("businessProfile")}>
          {successMessage ? (
            <p className="mb-4 rounded-md bg-emerald-50 p-3 text-sm font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              {successMessage}
            </p>
          ) : null}
          {actionError ? (
            <p className="mb-4 rounded-md bg-rose-50 p-3 text-sm font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300">
              {actionError}
            </p>
          ) : null}
          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label={t("businessName")}
              placeholder="StorePilot Retail Group"
              value={currentBusinessName}
              disabled={!canManageStores}
              onChange={(e) => setBusinessName(e.target.value)}
            />
            <Field
              label={t("code")}
              placeholder="STORE-01"
              value={currentStoreCode}
              disabled={!canManageStores}
              onChange={(e) => setStoreCode(e.target.value)}
            />
            <Field
              label={t("defaultCurrency")}
              placeholder="USD"
              value={currency}
              disabled={!canManageStores}
              onChange={(e) => setCurrency(e.target.value)}
            />
            <Field
              label={t("timezone")}
              placeholder="Asia/Bangkok"
              value={timezone}
              disabled={!canManageStores}
              onChange={(e) => setTimezone(e.target.value)}
            />
            <div className="md:col-span-2">
              <Field
                label={t("productDescription")}
                placeholder="Primary retail business operations"
                value={currentDescription}
                disabled={!canManageStores}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
        </Section>

        <Section title={t("accessRoles")} aside={<ShieldCheck size={16} className="text-slate-400" />}>
          <div className="space-y-3">
            {[
              ["OWNER", t("fullControl")],
              ["MANAGER", t("manageOperations")],
              ["STAFF", t("staffAccess")],
            ].map(([role, copy]) => (
              <div key={role} className="flex items-start justify-between gap-4 rounded-md border border-slate-200 p-4 dark:border-slate-800">
                <div>
                  <Badge tone={role === "OWNER" ? "rose" : role === "MANAGER" ? "blue" : "emerald"}>{role}</Badge>
                  <div className="mt-2 text-sm text-slate-600 dark:text-slate-400">{copy}</div>
                </div>
                <UserCog size={17} className="text-slate-400" />
              </div>
            ))}
          </div>
        </Section>
      </div>

      <div className="mt-6">
        <Section title={t("userAdmin")}>
          <ResourceState
            isLoading={isLoading}
            error={error}
            isEmpty={!users.length}
            emptyTitle={t("empty")}
            emptyDescription={t("emptyDescription")}
            forbiddenTitle={t("forbidden")}
            forbiddenDescription={t("forbiddenDescription")}
            errorTitle={t("requestFailed")}
            retryLabel={t("retry")}
            onRetry={reload}
          >
            <DataTable
              columns={[t("name"), t("email"), t("role"), t("status"), t("management")]}
              rows={users.map((user) => [
                <span key="name" className="font-semibold text-slate-950 dark:text-slate-50">{user.name ?? "-"}</span>,
                user.email,
                <Badge key="role" tone={user.role === "OWNER" ? "rose" : user.role === "MANAGER" ? "blue" : "emerald"}>{user.role}</Badge>,
                <Badge key="status" tone={user.isBanned ? "rose" : "emerald"}>{user.isBanned ? "BANNED" : t("active")}</Badge>,
                <div key="actions" className="flex flex-wrap gap-2">
                  {user.role !== "OWNER" ? (
                    <button onClick={() => updateUser(user.id, { role: user.role === "MANAGER" ? "STAFF" : "MANAGER" })} className="rounded-md border border-slate-200 px-2 py-1 text-xs font-semibold hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900">
                      {user.role === "MANAGER" ? t("demote") : t("promote")}
                    </button>
                  ) : null}
                  {user.role !== "OWNER" ? (
                    <button onClick={() => updateUser(user.id, { isBanned: !user.isBanned })} className="rounded-md border border-slate-200 px-2 py-1 text-xs font-semibold hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900">
                      {user.isBanned ? t("unban") : t("ban")}
                    </button>
                  ) : null}
                  {user.role !== "OWNER" ? (
                    <button onClick={() => deleteUser(user.id)} className="rounded-md border border-rose-200 px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950">
                      {t("delete")}
                    </button>
                  ) : null}
                </div>,
              ])}
            />
          </ResourceState>
        </Section>
      </div>
    </DashboardShell>
  );
}
