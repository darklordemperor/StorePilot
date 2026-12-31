"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { preferredLanguage, translations, type Language, type TranslationKey } from "@/lib/i18n";

export type ThemeMode = "light" | "dark" | "system";
/** "language" follows the language: IBM Plex Sans Thai for Thai, Geist for English. */
export type FontChoice = "language" | "plex" | "device";

type PreferencesContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  font: FontChoice;
  setFont: (font: FontChoice) => void;
  t:(key: TranslationKey) => string;
};

const LANGUAGE_KEY = "storepilot.language";
const THEME_KEY = "storepilot.theme";
const FONT_KEY = "storepilot.font";
const PREFERENCE_KEYS: (string | null)[] = [LANGUAGE_KEY, THEME_KEY, FONT_KEY, null];
const DEFAULT_LANGUAGE: Language = "th";
const DEFAULT_THEME: ThemeMode = "system";
const DEFAULT_FONT: FontChoice = "language";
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
    if (PREFERENCE_KEYS.includes(event.key)) {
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

  return preferredLanguage(window.localStorage.getItem(LANGUAGE_KEY));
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

function readFont(): FontChoice {
  const stored = window.localStorage.getItem(FONT_KEY);
  return stored === "plex" || stored === "device" ? stored : DEFAULT_FONT;
}

function getServerFont(): FontChoice {
  return DEFAULT_FONT;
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
  const font = useSyncExternalStore(subscribePreferences, readFont, getServerFont);

  const setLanguage = useCallback((nextLanguage: Language) => {
    window.localStorage.setItem(LANGUAGE_KEY, nextLanguage);
    emitPreferencesChange();
  }, []);

  const setTheme = useCallback((nextTheme: ThemeMode) => {
    window.localStorage.setItem(THEME_KEY, nextTheme);
    emitPreferencesChange();
  }, []);

  const setFont = useCallback((nextFont: FontChoice) => {
    window.localStorage.setItem(FONT_KEY, nextFont);
    emitPreferencesChange();
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    document.documentElement.dataset.font = font;
  }, [font]);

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
      font,
      setFont,
      t: (key: TranslationKey) => translations[language][key],
    }),
    [language, setLanguage, theme, setTheme, font, setFont],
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
