"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { api, ApiError } from "@/lib/api";
import type { AuthResponse, AuthState, AuthUser, LoginInput, RegisterInput } from "@/lib/auth";
import { shareRefresh, withSessionLock } from "@/lib/session-recovery";
import { usePreferences } from "./app-preferences-provider";
import { clearResourceCache } from "@/lib/resource-cache";

// Only says that this browser has a session, so other tabs can follow it. The
// access token stays in memory, and the refresh token in an HttpOnly cookie.
const SIGNED_IN_KEY = "storepilot.signedIn";
const OLD_STORAGE_KEY = "storepilot.auth";

let session: AuthState | null = null;
let sessionChanges = 0;
let renewing = false;
let expired: { path: string; scope: string } | null = null;
const scopeOf = (user: AuthUser) => JSON.stringify([user.id, user.role, user.storeId, user.branchId]);
const listeners = new Set<() => void>();

type AuthContextValue = {
  auth: AuthState | null;
  isLoading: boolean;
  login: (input: LoginInput) => Promise<string>;
  expired: boolean;
  register: (input: RegisterInput) => Promise<{ confirmationRequired: boolean }>;
  logout: () => Promise<void>;
  refresh: () => Promise<AuthState | null>;
  updateUser: (user: AuthUser) => void;
  /** Ends every session of this user and starts a new one here. */
  changePassword: (input: { currentPassword: string; newPassword: string }) => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setSession(next: AuthState | null) {
  session = next;
  sessionChanges += 1;
  listeners.forEach((listener) => listener());
}

function startSession({ accessToken, user }: AuthResponse) {
  clearResourceCache();
  expired = null;
  setSession({ accessToken, user });
}

function endSession(dueToExpiry = false) {
  const path = window.location.pathname;
  expired = dueToExpiry && session ? {
    scope: scopeOf(session.user),
    path: /^\/dashboard(?:\/[a-z0-9-]+)*$/.test(path) ? path : "/dashboard",
  } : null;
  window.localStorage.removeItem(SIGNED_IN_KEY);
  clearResourceCache();
  setSession(null);
}

/** Gets a new access token with the cookie. Callers at the same time share it. */
const restoreSession = shareRefresh(async (): Promise<AuthState | null> => {
  const before = sessionChanges;
  renewing = Boolean(session);
  listeners.forEach((listener) => listener());
  return withSessionLock(async () => {
    if (before !== sessionChanges || !window.localStorage.getItem(SIGNED_IN_KEY)) return session;
    return api.refresh();
  })
    .then((response) => {
      // Someone signed in or out meanwhile, and that counts.
      if (response && sessionChanges === before) startSession(response);
      return session;
    })
    .catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 401 && sessionChanges === before) endSession(true);
      throw error;
    }).finally(() => {
      renewing = false;
      listeners.forEach((listener) => listener());
    });
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { t } = usePreferences();
  const busy = useSyncExternalStore(subscribe, () => renewing, () => false);
  const timedOut = useSyncExternalStore(subscribe, () => Boolean(expired), () => false);
  const [isReady, setIsReady] = useState(false);
  const auth = useSyncExternalStore(subscribe, () => session, () => null);

  useEffect(() => {
    let cancelled = false;
    if (window.localStorage.getItem(OLD_STORAGE_KEY)) {
      window.localStorage.setItem(SIGNED_IN_KEY, "1");
      window.localStorage.removeItem(OLD_STORAGE_KEY);
    }
    const wasSignedIn = window.localStorage.getItem(SIGNED_IN_KEY) !== null;
    void (wasSignedIn && !session ? restoreSession() : Promise.resolve(null))
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setIsReady(true);
      });

    function followOtherTabs(event: StorageEvent) {
      if (event.key !== SIGNED_IN_KEY && event.key !== null) return;
      if (window.localStorage.getItem(SIGNED_IN_KEY) === null) endSession();
      else {
        clearResourceCache();
        setSession(null);
        setIsReady(false);
        void restoreSession().catch(() => null).finally(() => {
          if (!cancelled) setIsReady(true);
        });
      }
    }
    window.addEventListener("storage", followOtherTabs);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", followOtherTabs);
    };
  }, []);

  const signIn = useCallback((response: AuthResponse) => {
    startSession(response);
    // A new value each time, so other tabs switch to this account too.
    window.localStorage.setItem(SIGNED_IN_KEY, String(Date.now()));
  }, []);

  const login = useCallback(
    async (input: LoginInput) => withSessionLock(async () => {
      const response = await api.login(input);
      const destination = expired?.scope === scopeOf(response.user) ? expired.path : "/dashboard";
      signIn(response);
      return destination;
    }),
    [signIn],
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      const response = await api.register(input);
      if ("confirmationRequired" in response) return { confirmationRequired: true };
      signIn(response);
      return { confirmationRequired: false };
    },
    [signIn],
  );

  const logout = useCallback(async () => {
    await withSessionLock(async () => {
      await api.logout().catch(() => undefined);
      endSession();
    });
  }, []);

  const changePassword = useCallback(
    async (input: { currentPassword: string; newPassword: string }) => {
      if (session) signIn(await api.changePassword(session.accessToken, input));
    },
    [signIn],
  );

  const updateUser = useCallback((user: AuthUser) => {
    if (session) setSession({ ...session, user: { ...session.user, ...user } });
  }, []);

  const value = useMemo(
    () => ({
      auth: isReady ? auth : null,
      isLoading: !isReady,
      expired: timedOut,
      login,
      register,
      logout,
      refresh: restoreSession,
      updateUser,
      changePassword,
    }),
    [auth, isReady, login, register, logout, updateUser, changePassword, timedOut],
  );

  return (
    <AuthContext.Provider value={value}>
      {busy && <div role="status" className="fixed top-3 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-surface p-3 shadow">{t("sessionRenewing")}</div>}
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider");
  }

  return context;
}
