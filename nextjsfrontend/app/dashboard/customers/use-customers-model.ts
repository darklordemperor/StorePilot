import { useCallback, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api, type CustomerDirectory } from "@/lib/api";
import { canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { useCustomerResourceLabels } from "./customer-ui";

export const pageSize = 20;

export function useCustomersModel() {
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
      api.customerDirectory(token, {
        search,
        storeId: effectiveStoreId,
        segmentId,
        limit: pageSize,
        offset: page * pageSize,
      }),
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

  return {
    auth,
    t,
    canEdit,
    segments,
    storeId,
    segmentId,
    setPage,
    selected,
    setSelected,
    setEditing,
    firstField,
    effectiveStoreId,
    directory,
    noNumber,
    customerStores,
    groups,
    topCustomer,
    applySegment,
    segmentsChanged,
    customerDirectory: {
      t,
      labels,
      canEdit,
      canDelete,
      segments,
      setSearch,
      storeId,
      setStoreId,
      segmentId,
      setSegmentId,
      page,
      setPage,
      setSelected,
      setEditing,
      actionError,
      setActionError,
      isSaving,
      directoryHeading,
      directory,
      customerStores,
      groups,
      applySegment,
      deleteCustomer,
    },
    customerProfile: {
      t,
      labels,
      canEdit,
      stores,
      editing,
      setEditing,
      isSaving,
      firstField,
      customerStores,
      saveCustomer,
    },
  };
}
