"use client";

import { ShieldCheck, UserCog } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { DashboardShell } from "@/components/dashboard-shell";
import { ApiKeysPanel } from "@/components/api-keys-panel";
import { DailyDigestPanel } from "@/components/daily-digest-panel";
import { FxRatesPanel } from "@/components/fx-rates-panel";
import { PromoCodesPanel } from "@/components/promo-codes-panel";
import { SetPasswordForm } from "@/components/set-password-form";
import { SystemHealthPanel } from "@/components/system-health-panel";
import { TotpSecurityPanel } from "@/components/totp-security-panel";
import { UserProfilePanel } from "@/components/user-profile-panel";
import { WebhooksSettingsPanel } from "@/components/webhooks-settings-panel";
import { Badge, DataTable, Field, PageAction, Section } from "@/components/dashboard-ui";
import { ResourceState } from "@/components/resource-state";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError } from "@/lib/api";
import type { AuthSession, Branch, Store } from "@/lib/api";
import type { AuthUser, Role } from "@/lib/auth";
import { formatDateTime } from "@/lib/dashboard-data";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

type SettingsPayload = {
  users: AuthUser[];
  stores: Store[];
  branches: Branch[];
  sessions: AuthSession[];
};

export default function SettingsPage() {
  const { auth, logout } = useAuth();
  const { t } = usePreferences();
  const { reloadStores } = useStoreContext();
  const canManageStores = auth?.user.role === "OWNER" || auth?.user.role === "MANAGER";

  const loadSettings = useCallback(async (token: string): Promise<SettingsPayload> => {
    const [users, stores, branches, sessions] = await Promise.all([
      api.users(token),
      api.stores(token),
      api.branches(token),
      api.sessions(token),
    ]);
    return { users, stores, branches, sessions };
  }, []);

  const { data, error, isLoading, reload } = useApiResource<SettingsPayload>(
    loadSettings,
    "dashboard:settings",
  );

  const users = data?.users ?? [];
  const stores = data?.stores ?? [];
  const branches = data?.branches ?? [];
  const sessions = data?.sessions ?? [];
  const primaryStore = stores[0];
  const isOwner = auth?.user.role === "OWNER";

  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserName, setNewUserName] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState<Role>("STAFF");
  const [newUserStoreId, setNewUserStoreId] = useState("");
  const [newUserBranchId, setNewUserBranchId] = useState("");
  const [creatingUser, setCreatingUser] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);

  const [businessName, setBusinessName] = useState<string | null>(null);
  const [storeCode, setStoreCode] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [currency, setCurrency] = useState<string | null>(null);
  const [timezone, setTimezone] = useState<string | null>(null);
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const currentBusinessName = businessName ?? primaryStore?.name ?? "";
  const currentStoreCode = storeCode ?? primaryStore?.code ?? "";
  const currentDescription = description ?? primaryStore?.description ?? "";
  const currentCurrency = currency ?? primaryStore?.currency ?? "USD";
  const currentTimezone = timezone ?? primaryStore?.timezone ?? "Asia/Bangkok";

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
        currency: currentCurrency.trim().toUpperCase() || undefined,
        timezone: currentTimezone.trim() || undefined,
      });
      clearResourceCache();
      reloadStores();
      setSuccessMessage(t("saveSuccess"));
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsSaving(false);
    }
  }

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || creatingUser) return;
    setCreatingUser(true);
    setActionError("");
    setSuccessMessage("");
    try {
      await api.createUser(auth.accessToken, {
        email: newUserEmail.trim(),
        password: newUserPassword,
        name: newUserName.trim() || undefined,
        role: newUserRole,
        storeId: newUserStoreId || undefined,
        branchId: newUserBranchId || undefined,
      });
      setNewUserEmail("");
      setNewUserName("");
      setNewUserPassword("");
      setNewUserRole("STAFF");
      setNewUserStoreId("");
      setNewUserBranchId("");
      clearResourceCache();
      setSuccessMessage(t("userCreated"));
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setCreatingUser(false);
    }
  }

  async function updateUser(
    id: string,
    input: { role?: Role; isBanned?: boolean; storeId?: string; branchId?: string },
  ) {
    if (!auth?.accessToken) return;
    setActionError("");
    setSuccessMessage("");
    try {
      await api.updateUser(auth.accessToken, id, input);
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    }
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth?.accessToken || changingPassword) return;
    setChangingPassword(true);
    setActionError("");
    setSuccessMessage("");
    try {
      await api.changePassword(auth.accessToken, { currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setSuccessMessage(t("passwordUpdated"));
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleLogoutAll() {
    if (!auth?.accessToken) return;
    setActionError("");
    try {
      await api.logoutAll(auth.accessToken);
      await logout();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    }
  }

  async function deleteUser(id: string) {
    if (!auth?.accessToken) return;
    setActionError("");
    setSuccessMessage("");
    try {
      await api.deleteUser(auth.accessToken, id);
      setConfirmDeleteId(null);
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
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
            <p className="mb-4 rounded-md bg-success-surface p-3 text-sm font-medium text-success">
              {successMessage}
            </p>
          ) : null}
          <RequestErrorNotice error={actionError} className="mb-4 rounded-md bg-danger-surface p-3 text-sm font-medium text-danger" />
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
              value={currentCurrency}
              disabled={!canManageStores}
              onChange={(e) => setCurrency(e.target.value)}
            />
            <Field
              label={t("timezone")}
              placeholder="Asia/Bangkok"
              value={currentTimezone}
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

        <Section title={t("accessRoles")} aside={<ShieldCheck size={16} className="text-foreground-muted" />}>
          <div className="space-y-3">
            {[
              ["OWNER", t("fullControl")],
              ["MANAGER", t("manageOperations")],
              ["STAFF", t("staffAccess")],
            ].map(([role, copy]) => (
              <div key={role} className="flex items-start justify-between gap-4 rounded-md border border-ui-border bg-surface p-4 shadow-ui-control">
                <div>
                  <Badge tone={role === "OWNER" ? "rose" : role === "MANAGER" ? "blue" : "emerald"}>{role}</Badge>
                  <div className="mt-2 text-sm text-foreground-secondary">{copy}</div>
                </div>
                <UserCog size={17} className="text-foreground-muted" />
              </div>
            ))}
          </div>
        </Section>
      </div>

      <div className="mt-6 space-y-6">
        <UserProfilePanel onSaved={reload} />

        <Section title={t("accountSecurity")}>
          <form onSubmit={handleChangePassword} className="grid gap-4 md:grid-cols-2">
            <Field
              label={t("currentPassword")}
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
            <Field
              label={t("newPassword")}
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <div className="flex flex-wrap gap-3 md:col-span-2">
              <PageAction type="submit" disabled={changingPassword}>
                {changingPassword ? t("loading") : t("changePassword")}
              </PageAction>
              <button
                type="button"
                onClick={() => void handleLogoutAll()}
                className="inline-flex min-h-11 items-center justify-center rounded-md border border-rose-200 bg-surface px-3 text-sm font-semibold text-danger shadow-ui-control hover:bg-danger-surface dark:border-rose-900"
              >
                {t("signOutAllSessions")}
              </button>
            </div>
          </form>
        </Section>

        {isOwner ? (
          <Section title={t("addUser")}>
            <form onSubmit={createUser} className="grid gap-4 md:grid-cols-3">
              <Field
                label={t("name")}
                placeholder="Jane Staff"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
              />
              <Field
                label={t("email")}
                type="email"
                required
                placeholder="staff@storepilot.local"
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
              />
              <Field
                label={t("temporaryPassword")}
                type="password"
                required
                minLength={8}
                placeholder="••••••••"
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
              />
              <label className="block text-sm font-semibold">
                {t("role")}
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as Role)}
                  className="mt-1 h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field"
                >
                  <option value="STAFF">STAFF</option>
                  <option value="MANAGER">MANAGER</option>
                  <option value="OWNER">OWNER</option>
                </select>
              </label>
              <label className="block text-sm font-semibold">
                {t("assignStore")}
                <select
                  value={newUserStoreId}
                  onChange={(e) => {
                    setNewUserStoreId(e.target.value);
                    setNewUserBranchId("");
                  }}
                  className="mt-1 h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field"
                >
                  <option value="">—</option>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-semibold">
                {t("assignBranch")}
                <select
                  value={newUserBranchId}
                  onChange={(e) => setNewUserBranchId(e.target.value)}
                  className="mt-1 h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field"
                >
                  <option value="">—</option>
                  {branches
                    .filter((b) => !b.archivedAt && (!newUserStoreId || b.storeId === newUserStoreId))
                    .map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                </select>
              </label>
              <div className="md:col-span-3">
                <PageAction type="submit" disabled={creatingUser}>
                  {creatingUser ? t("loading") : t("createUser")}
                </PageAction>
              </div>
            </form>
          </Section>
        ) : null}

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
              columns={[t("name"), t("email"), t("role"), t("assignStore"), t("status"), t("management")]}
              rows={users.map((user) => {
                const isSelf = user.id === auth?.user.id;
                return [
                  <span key="name" className="font-semibold text-foreground">
                    {user.name ?? "-"}
                    {isSelf ? (
                      <span className="ml-2 text-xs font-normal text-foreground-secondary">
                        ({t("selfAccount")})
                      </span>
                    ) : null}
                  </span>,
                  user.email,
                  <Badge key="role" tone={user.role === "OWNER" ? "rose" : user.role === "MANAGER" ? "blue" : "emerald"}>{user.role}</Badge>,
                  <select
                    key="store"
                    aria-label={`${t("assignStore")} ${user.email}`}
                    value={user.storeId ?? ""}
                    disabled={!isOwner}
                    onChange={(e) =>
                      e.target.value
                        ? void updateUser(user.id, { storeId: e.target.value })
                        : undefined
                    }
                    className="h-9 rounded-md border border-ui-border bg-surface px-2 text-xs text-foreground shadow-ui-control"
                  >
                    <option value="">—</option>
                    {stores.map((store) => (
                      <option key={store.id} value={store.id}>
                        {store.name}
                      </option>
                    ))}
                  </select>,
                  <Badge key="status" tone={user.isBanned ? "rose" : "emerald"}>{user.isBanned ? t("banned") : t("active")}</Badge>,
                  <div key="actions" className="flex flex-wrap gap-2">
                    {user.role !== "OWNER" && !isSelf ? (
                      <button type="button" onClick={() => updateUser(user.id, { role: user.role === "MANAGER" ? "STAFF" : "MANAGER" })} className="rounded-md border border-ui-border px-2 py-1 text-xs font-semibold shadow-ui-control hover:bg-surface-muted">
                        {user.role === "MANAGER" ? t("demote") : t("promote")}
                      </button>
                    ) : null}
                    {user.role !== "OWNER" && !isSelf ? (
                      <button type="button" onClick={() => updateUser(user.id, { isBanned: !user.isBanned })} className="rounded-md border border-ui-border px-2 py-1 text-xs font-semibold shadow-ui-control hover:bg-surface-muted">
                        {user.isBanned ? t("unban") : t("ban")}
                      </button>
                    ) : null}
                    {isOwner && !isSelf ? <SetPasswordForm userId={user.id} email={user.email} /> : null}
                    {user.role !== "OWNER" && !isSelf ? (
                      confirmDeleteId === user.id ? (
                        <span className="inline-flex items-center gap-1.5">
                          <button type="button" onClick={() => deleteUser(user.id)} className="rounded-md bg-danger px-2 py-1 text-xs font-semibold text-white">
                            {t("confirmDeleteUser")}
                          </button>
                          <button type="button" onClick={() => setConfirmDeleteId(null)} className="rounded-md border border-ui-border px-2 py-1 text-xs font-semibold">
                            {t("cancel")}
                          </button>
                        </span>
                      ) : (
                        <button type="button" onClick={() => setConfirmDeleteId(user.id)} className="rounded-md border border-rose-200 px-2 py-1 text-xs font-semibold text-danger shadow-ui-control hover:bg-danger-surface dark:border-rose-900">
                          {t("delete")}
                        </button>
                      )
                    ) : null}
                  </div>,
                ];
              })}
            />
          </ResourceState>
        </Section>
      </div>

      {sessions.length > 0 ? (
        <div className="mt-6">
          <Section title={t("activeSessions")}>
            <DataTable
              columns={["Session ID", "Created", "Expires", t("actions")]}
              rows={sessions.map((session) => [
                <span key="id" className="font-mono text-xs">{session.id.slice(0, 8)}</span>,
                formatDateTime(session.createdAt),
                formatDateTime(session.expiresAt),
                <button
                  key="revoke"
                  type="button"
                  onClick={async () => {
                    if (!auth?.accessToken) return;
                    setActionError("");
                    try {
                      await api.revokeSession(auth.accessToken, session.id);
                      clearResourceCache();
                      reload();
                    } catch (err) {
                      setActionError(err instanceof ApiError ? err : t("requestFailed"));
                    }
                  }}
                  className="rounded-md border border-rose-200 px-2.5 py-1 text-xs font-semibold text-danger hover:bg-danger-surface dark:border-rose-900"
                >
                  {t("revokeSession")}
                </button>,
              ])}
            />
          </Section>
        </div>
      ) : null}

      {canManageStores ? (
        <div className="mt-6 space-y-6">
          <TotpSecurityPanel />
          <PromoCodesPanel />
        </div>
      ) : null}

      {isOwner ? (
        <div className="mt-6 space-y-6">
          <DailyDigestPanel />
          <FxRatesPanel />
          <ApiKeysPanel />
          <WebhooksSettingsPanel />
          <SystemHealthPanel />
        </div>
      ) : null}
    </DashboardShell>
  );
}
