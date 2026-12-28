import { useCallback, useState, type ChangeEvent, type FormEvent } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError } from "@/lib/api";
import type { AuthSession, Branch, Store } from "@/lib/api";
import type { AuthUser, Role } from "@/lib/auth";
import { canAdminUsers, canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";

type SettingsPayload = {
  users: AuthUser[];
  stores: Store[];
  branches: Branch[];
  sessions: AuthSession[];
};

type StoreProfile = Record<
  "name" | "code" | "description" | "currency" | "timezone" | "pointsEarnAmount" | "pointValue" | "taxRate",
  string
>;

export function useSettingsModel() {
  const { auth, changePassword, logout } = useAuth();
  const { t, font, setFont } = usePreferences();
  const { activeStoreId, reloadStores } = useStoreContext();
  const canManageStores = canManage(auth?.user.role);
  const isOwner = canAdminUsers(auth?.user.role);

  const loadSettings = useCallback(
    async (token: string): Promise<SettingsPayload> => {
      const [users, stores, branches, sessions] = await Promise.all([
        isOwner ? api.users(token) : [],
        api.stores(token),
        api.branches(token),
        api.sessions(token),
      ]);
      return { users, stores, branches, sessions };
    },
    [isOwner],
  );

  const { data, error, isLoading, reload } = useApiResource<SettingsPayload>(loadSettings, "dashboard:settings");

  const users = data?.users ?? [];
  const stores = data?.stores ?? [];
  const branches = data?.branches ?? [];
  const sessions = data?.sessions ?? [];
  const store = stores.find((item) => item.id === activeStoreId) ?? stores[0];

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

  const [profileDraft, setProfileDraft] = useState<{ storeId: string; changes: Partial<StoreProfile> } | null>(
    null,
  );
  const [taxInclusiveDraft, setTaxInclusiveDraft] = useState<{ storeId: string; value: boolean } | null>(null);
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const profile: StoreProfile = {
    name: store?.name ?? "",
    code: store?.code ?? "",
    description: store?.description ?? "",
    currency: store?.currency ?? "USD",
    timezone: store?.timezone ?? "Asia/Bangkok",
    pointsEarnAmount: store?.pointsEarnAmount ?? "10",
    pointValue: store?.pointValue ?? "1",
    taxRate: store?.taxRate ?? "0",
    // Changes to one store must not end up in another one.
    ...(profileDraft?.storeId === store?.id ? profileDraft?.changes : {}),
  };
  const taxInclusive =
    (taxInclusiveDraft?.storeId === store?.id ? taxInclusiveDraft?.value : undefined) ??
    store?.taxInclusive ??
    false;
  const profileField = (key: keyof StoreProfile) => ({
    value: profile[key],
    disabled: !canManageStores || !store,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const { value } = event.target;
      if (!store) return;
      setProfileDraft((current) => ({
        storeId: store.id,
        changes: { ...(current?.storeId === store.id ? current.changes : {}), [key]: value },
      }));
    },
  });

  async function saveBusinessProfile() {
    if (!auth?.accessToken || !store) return;
    setIsSaving(true);
    setActionError("");
    setSuccessMessage("");

    try {
      await api.updateStore(auth.accessToken, store.id, {
        name: profile.name.trim() || store.name,
        code: profile.code.trim() || undefined,
        description: profile.description.trim() || undefined,
        currency: profile.currency.trim().toUpperCase() || undefined,
        timezone: profile.timezone.trim() || undefined,
        pointsEarnAmount: profile.pointsEarnAmount.trim() ? Number(profile.pointsEarnAmount) : undefined,
        pointValue: profile.pointValue.trim() ? Number(profile.pointValue) : undefined,
        taxRate: profile.taxRate.trim() ? Number(profile.taxRate) : undefined,
        taxInclusive,
      });
      setProfileDraft(null);
      setTaxInclusiveDraft(null);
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
      await changePassword({ currentPassword, newPassword });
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

  return {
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
    businessSettings: {
      t,
      canManageStores,
      store,
      setTaxInclusiveDraft,
      actionError,
      successMessage,
      taxInclusive,
      profileField,
    },
    newUserPanel: {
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
    },
    userAdminPanel: {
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
    },
    sessionPanel: { auth, t, reload, sessions, setActionError },
  };
}
