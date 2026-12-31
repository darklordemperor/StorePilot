"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useAuth } from "@/components/auth-provider";
import { api, type Store } from "@/lib/api";
import { setActiveStoreFormatting } from "@/lib/dashboard-data";

const STORE_KEY = "storepilot.activeStoreId";

type StoreContextValue = {
  stores: Store[];
  loadingStores: boolean;
  activeStore: Store | null;
  activeStoreId: string;
  setActiveStoreId: (storeId: string) => void;
  defaultBranchId: string;
  currency: string;
  timezone: string;
  reloadStores: () => void;
};

const StoreContext = createContext<StoreContextValue | undefined>(undefined);

export function StoreContextProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { auth } = useAuth();
  const [stores, setStores] = useState<Store[]>([]);
  const [resolved, setResolved] = useState(false);
  const loadingStores = Boolean(auth?.accessToken) && !resolved;
  const [selectedStoreId, setSelectedStoreId] = useState<string>("");
  const [revision, setRevision] = useState(0);

  const reloadStores = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!auth?.accessToken) {
      setActiveStoreFormatting({ currency: "USD", timezone: undefined });
      queueMicrotask(() => {
        setResolved(false);
        setStores([]);
        setSelectedStoreId("");
      });
      return;
    }

    let cancelled = false;
    api
      .stores(auth.accessToken)
      .then((loaded) => {
        if (cancelled) return;
        setStores(loaded);
        setResolved(true);
        const saved =
          typeof window !== "undefined"
            ? window.localStorage.getItem(STORE_KEY)
            : null;
        const preferred =
          auth.user.storeId ??
          (saved && loaded.some((s) => s.id === saved) ? saved : null) ??
          loaded[0]?.id ??
          "";
        setSelectedStoreId(preferred);
      })
      .catch(() => {
        if (!cancelled) {
          setStores([]);
          setResolved(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [auth?.accessToken, auth?.user.storeId, revision]);

  const activeStore = useMemo(
    () =>
      stores.find((s) => s.id === selectedStoreId) ?? stores[0] ?? null,
    [stores, selectedStoreId],
  );

  const currency = activeStore?.currency ?? "USD";
  const timezone = activeStore?.timezone ?? "Asia/Bangkok";

  useEffect(() => {
    setActiveStoreFormatting({ currency, timezone });
  }, [currency, timezone]);

  const setActiveStoreId = useCallback((storeId: string) => {
    setSelectedStoreId(storeId);
    if (typeof window !== "undefined") {
      if (storeId) window.localStorage.setItem(STORE_KEY, storeId);
      else window.localStorage.removeItem(STORE_KEY);
    }
  }, []);

  const defaultBranchId = auth?.user.branchId ?? "";

  const value = useMemo(
    () => ({
      stores,
      loadingStores,
      activeStore,
      activeStoreId: activeStore?.id ?? "",
      setActiveStoreId,
      defaultBranchId,
      currency,
      timezone,
      reloadStores,
    }),
    [
      stores,
      loadingStores,
      activeStore,
      setActiveStoreId,
      defaultBranchId,
      currency,
      timezone,
      reloadStores,
    ],
  );

  return (
    <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
  );
}

export function useStoreContext() {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error("useStoreContext must be used inside StoreContextProvider");
  }
  return ctx;
}
