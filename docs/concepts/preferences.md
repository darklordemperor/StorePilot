# Why does a register start in Thai?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

A shared terminal needs a predictable first render. Thai and the system theme give the initial page stable defaults.

```mermaid
flowchart TD
    A["Server defaults"] --> B["Browser preferences"] --> C["Storage change"]
```

## Follow the implementation

[app-preferences-provider.tsx · L27–33](../../nextjsfrontend/components/app-preferences-provider.tsx#L27-L33)

```tsx
const LANGUAGE_KEY = "storepilot.language";
const THEME_KEY = "storepilot.theme";
const FONT_KEY = "storepilot.font";
const PREFERENCE_KEYS: (string | null)[] = [LANGUAGE_KEY, THEME_KEY, FONT_KEY, null];
const DEFAULT_LANGUAGE: Language = "th";
const DEFAULT_THEME: ThemeMode = "system";
const DEFAULT_FONT: FontChoice = "language";
```

The provider listens for relevant storage changes and removes listeners during cleanup. Preferences belong to the browser.

[app-preferences-provider.tsx · L48–56](../../nextjsfrontend/components/app-preferences-provider.tsx#L48-L56)

```tsx
  const onStorage = (event: StorageEvent) => {
    if (PREFERENCE_KEYS.includes(event.key)) {
      callback();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    preferenceListeners.delete(callback);
    window.removeEventListener("storage", onStorage);
```

## Check the outcome

Compare the keys against the listener filter. Another device can show a different language even for the same account.

Related · [What happens when two tabs refresh?](sessions.md)

---

Previous · [How does a checkout reach Nest?](startup.md) · Next · [Why can a correct password still fail?](login.md)
