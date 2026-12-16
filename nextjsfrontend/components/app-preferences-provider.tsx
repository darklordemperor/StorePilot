"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { translations, type Language, type TranslationKey } from "@/lib/i18n";

export type ThemeMode = "light" | "dark" | "system";

type PreferencesContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  t: (key: TranslationKey) => string;
};

const LANGUAGE_KEY = "storepilot.language";
const THEME_KEY = "storepilot.theme";
const DEFAULT_LANGUAGE: Language = "th";
const DEFAULT_THEME: ThemeMode = "system";
const PreferencesContext = createContext<PreferencesContextValue | undefined>(
  undefined,
);

const preferenceListeners = new Set<() => void>();

function emitPreferencesChange() {
  for (const listener of preferenceListeners) {
    listener();
  }
}

function subscribePreferences(callback: () => void) {
  preferenceListeners.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key === LANGUAGE_KEY || event.key === THEME_KEY || event.key === null) {
      callback();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    preferenceListeners.delete(callback);
    window.removeEventListener("storage", onStorage);
  };
}

function readLanguage(): Language {
  if (typeof window === "undefined") {
    return DEFAULT_LANGUAGE;
  }

  return window.localStorage.getItem(LANGUAGE_KEY) === "en" ? "en" : "th";
}

function readTheme(): ThemeMode {
  if (typeof window === "undefined") {
    return DEFAULT_THEME;
  }

  const stored = window.localStorage.getItem(THEME_KEY);
  return stored === "light" || stored === "dark" || stored === "system"
    ? stored
    : DEFAULT_THEME;
}

function getServerLanguage(): Language {
  return DEFAULT_LANGUAGE;
}

function getServerTheme(): ThemeMode {
  return DEFAULT_THEME;
}

function applyTheme(theme: ThemeMode) {
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const shouldUseDark = theme === "dark" || (theme === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", shouldUseDark);
  document.documentElement.dataset.theme = theme;
}

export function AppPreferencesProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const language = useSyncExternalStore(
    subscribePreferences,
    readLanguage,
    getServerLanguage,
  );
  const theme = useSyncExternalStore(
    subscribePreferences,
    readTheme,
    getServerTheme,
  );

  const setLanguage = useCallback((nextLanguage: Language) => {
    window.localStorage.setItem(LANGUAGE_KEY, nextLanguage);
    emitPreferencesChange();
  }, []);

  const setTheme = useCallback((nextTheme: ThemeMode) => {
    window.localStorage.setItem(THEME_KEY, nextTheme);
    emitPreferencesChange();
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    applyTheme(theme);

    if (theme !== "system") {
      return;
    }

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [theme]);

  const value = useMemo(
    () => ({
      language,
      setLanguage,
      theme,
      setTheme,
      t: (key: TranslationKey) => translations[language][key],
    }),
    [language, setLanguage, theme, setTheme],
  );

  return (
    <PreferencesContext.Provider value={value}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  const context = useContext(PreferencesContext);

  if (!context) {
    throw new Error("usePreferences must be used inside AppPreferencesProvider");
  }

  return context;
}
