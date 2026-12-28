"use client";

import { ShieldCheck, UserCog } from "lucide-react";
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
import { TableSkeleton } from "@/components/skeleton";
import { ResourceState } from "@/components/resource-state";
import { type FontChoice } from "@/components/app-preferences-provider";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { api, ApiError } from "@/lib/api";
import type { Role } from "@/lib/auth";
import { formatDateTime } from "@/lib/dashboard-data";
import { roleLabels } from "@/lib/i18n";
import { clearResourceCache } from "@/lib/use-api-resource";
import { useSettingsModel } from "./use-settings-model";

export default function SettingsPage() {
  const model = useSettingsModel();
  const {
    t,
    font,
    setFont,
    canManageStores,
    isOwner,
    reload,
    store,
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    changingPassword,
    isSaving,
    saveBusinessProfile,
    handleChangePassword,
    handleLogoutAll,
  } = model;
  return (
    <DashboardShell
      title={t("settings")}
      description={t("settingsDescription")}
      action={
        canManageStores ? (
          <PageAction onClick={saveBusinessProfile} disabled={isSaving || !store}>
            {isSaving ? t("loading") : t("saveChanges")}
          </PageAction>
        ) : null
      }
    >
      <BusinessSettings {...model.businessSettings} />

      <div className="mt-6 space-y-6">
        <UserProfilePanel onSaved={reload} />

        <Section title={t("displaySettings")}>
          <label className="block max-w-sm text-sm font-semibold text-foreground-secondary">
            {t("fontChoice")}
            <select
              value={font}
              onChange={(event) => setFont(event.target.value as FontChoice)}
              className="mt-2 h-11 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field"
            >
              <option value="language">{t("fontByLanguage")}</option>
              <option value="plex">{t("fontPlex")}</option>
              <option value="device">{t("fontDevice")}</option>
            </select>
          </label>
          <p className="mt-2 text-sm text-foreground-secondary">{t("fontDescription")}</p>
        </Section>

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

        <NewUserPanel {...model.newUserPanel} />

        <UserAdminPanel {...model.userAdminPanel} />
      </div>

      <SessionPanel {...model.sessionPanel} />
      <div className="mt-6 space-y-6">
        <TotpSecurityPanel />
        {canManageStores ? <PromoCodesPanel /> : null}
      </div>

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

function BusinessSettings({
  t,
  canManageStores,
  store,
  setTaxInclusiveDraft,
  actionError,
  successMessage,
  taxInclusive,
  profileField,
}: ReturnType<typeof useSettingsModel>["businessSettings"]) {
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Section title={t("businessProfile")}>
        {successMessage ? (
          <p className="mb-4 rounded-md bg-success-surface p-3 text-sm font-medium text-success">
            {successMessage}
          </p>
        ) : null}
        <RequestErrorNotice
          error={actionError}
          className="mb-4 rounded-md bg-danger-surface p-3 text-sm font-medium text-danger"
        />
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t("businessName")} placeholder="StorePilot Retail Group" {...profileField("name")} />
          <Field label={t("code")} placeholder="STORE-01" {...profileField("code")} />
          <Field label={t("defaultCurrency")} placeholder="USD" {...profileField("currency")} />
          <Field label={t("timezone")} placeholder="Asia/Bangkok" {...profileField("timezone")} />
          <Field
            label={t("pointsEarnAmount")}
            type="number"
            min="0"
            step="0.01"
            {...profileField("pointsEarnAmount")}
          />
          <Field label={t("pointValue")} type="number" min="0.01" step="0.01" {...profileField("pointValue")} />
          <Field
            label={t("taxRateDefault")}
            type="number"
            min="0"
            max="100"
            step="0.01"
            {...profileField("taxRate")}
          />
          <label className="flex items-start gap-2 self-end text-sm font-semibold text-foreground-secondary">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={taxInclusive}
              disabled={!canManageStores || !store}
              onChange={(event) => {
                if (store) setTaxInclusiveDraft({ storeId: store.id, value: event.target.checked });
              }}
            />
            <span>
              {t("pricesIncludeTax")}
              <span className="mt-1 block text-xs font-normal">{t("pricesIncludeTaxHint")}</span>
            </span>
          </label>
          <div className="md:col-span-2">
            <Field
              label={t("businessDescription")}
              placeholder="Primary retail business operations"
              {...profileField("description")}
            />
          </div>
        </div>
      </Section>

      <Section title={t("accessRoles")} aside={<ShieldCheck size={16} className="text-foreground-muted" />}>
        <div className="space-y-3">
          {[
            ["OWNER", t("fullControl")] as const,
            ["MANAGER", t("manageOperations")] as const,
            ["STAFF", t("staffAccess")] as const,
          ].map(([role, copy]) => (
            <div
              key={role}
              className="flex items-start justify-between gap-4 rounded-md border border-ui-border bg-surface p-4 shadow-ui-control"
            >
              <div>
                <Badge tone={role === "OWNER" ? "rose" : role === "MANAGER" ? "blue" : "emerald"}>
                  {t(roleLabels[role])}
                </Badge>
                <div className="mt-2 text-sm text-foreground-secondary">{copy}</div>
              </div>
              <UserCog size={17} className="text-foreground-muted" />
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

function NewUserPanel({
  t,
  isOwner,
  stores,
  branches,
  newUserEmail,
  setNewUserEmail,
  newUserName,
  setNewUserName,
  newUserPassword,
  setNewUserPassword,
  newUserRole,
  setNewUserRole,
  newUserStoreId,
  setNewUserStoreId,
  newUserBranchId,
  setNewUserBranchId,
  creatingUser,
  createUser,
}: ReturnType<typeof useSettingsModel>["newUserPanel"]) {
  return (
    <>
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
                {(["STAFF", "MANAGER", "OWNER"] as const).map((role) => (
                  <option key={role} value={role}>
                    {t(roleLabels[role])}
                  </option>
                ))}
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
    </>
  );
}

function UserAdminPanel({
  auth,
  t,
  isOwner,
  error,
  isLoading,
  reload,
  users,
  stores,
  confirmDeleteId,
  setConfirmDeleteId,
  updateUser,
  deleteUser,
}: ReturnType<typeof useSettingsModel>["userAdminPanel"]) {
  return (
    <>
      {isOwner ? (
        <Section title={t("userAdmin")}>
          <ResourceState
            skeleton={<TableSkeleton columns={6} />}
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
                  <Badge
                    key="role"
                    tone={user.role === "OWNER" ? "rose" : user.role === "MANAGER" ? "blue" : "emerald"}
                  >
                    {t(roleLabels[user.role])}
                  </Badge>,
                  <select
                    key="store"
                    aria-label={`${t("assignStore")} ${user.email}`}
                    value={user.storeId ?? ""}
                    disabled={!isOwner}
                    onChange={(e) =>
                      e.target.value ? void updateUser(user.id, { storeId: e.target.value }) : undefined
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
                  <Badge key="status" tone={user.isBanned ? "rose" : "emerald"}>
                    {user.isBanned ? t("banned") : t("active")}
                  </Badge>,
                  <div key="actions" className="flex flex-wrap gap-2">
                    {user.role !== "OWNER" && !isSelf ? (
                      <button
                        type="button"
                        onClick={() =>
                          updateUser(user.id, { role: user.role === "MANAGER" ? "STAFF" : "MANAGER" })
                        }
                        className="rounded-md border border-ui-border px-2 py-1 text-xs font-semibold shadow-ui-control hover:bg-surface-muted"
                      >
                        {user.role === "MANAGER" ? t("demote") : t("promote")}
                      </button>
                    ) : null}
                    {user.role !== "OWNER" && !isSelf ? (
                      <button
                        type="button"
                        onClick={() => updateUser(user.id, { isBanned: !user.isBanned })}
                        className="rounded-md border border-ui-border px-2 py-1 text-xs font-semibold shadow-ui-control hover:bg-surface-muted"
                      >
                        {user.isBanned ? t("unban") : t("ban")}
                      </button>
                    ) : null}
                    {isOwner && !isSelf ? <SetPasswordForm userId={user.id} email={user.email} /> : null}
                    {user.role !== "OWNER" && !isSelf ? (
                      confirmDeleteId === user.id ? (
                        <span className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => deleteUser(user.id)}
                            className="rounded-md bg-danger px-2 py-1 text-xs font-semibold text-white"
                          >
                            {t("confirmDeleteUser")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-md border border-ui-border px-2 py-1 text-xs font-semibold"
                          >
                            {t("cancel")}
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(user.id)}
                          className="rounded-md border border-rose-200 px-2 py-1 text-xs font-semibold text-danger shadow-ui-control hover:bg-danger-surface dark:border-rose-900"
                        >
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
      ) : null}
    </>
  );
}

function SessionPanel({
  auth,
  t,
  reload,
  sessions,
  setActionError,
}: ReturnType<typeof useSettingsModel>["sessionPanel"]) {
  return (
    <>
      {sessions.length > 0 ? (
        <div className="mt-6">
          <Section title={t("activeSessions")}>
            <DataTable
              columns={[t("session"), t("sessionStarted"), t("sessionExpires"), t("actions")]}
              rows={sessions.map((session) => [
                <span key="id" className="font-mono text-xs">
                  {session.id.slice(0, 8)}
                </span>,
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
    </>
  );
}
