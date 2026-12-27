# Can an old response replace the next screen?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

Changing screens while a query runs leaves an outstanding request. The hook checks a cancellation flag before publishing data and bounds refresh handling for a 401.

```mermaid
flowchart TD
    A["Start load"] --> B["Check cancellation"] --> C["Render current result"]
```

## Follow the implementation

[use-api-resource.ts · L30–43](../../nextjsfrontend/lib/use-api-resource.ts#L30-L43)

```ts
      try {
        const data = await load(token);
        if (!cancelled) setResult({ ...request, data, error: null });
      } catch (failure) {
        if (cancelled) return;
        const refreshedForRequest = lastRefresh.current?.load === load && lastRefresh.current.attempt === attempt && lastRefresh.current.revision === revision;
        if (failure instanceof ApiError && failure.status === 401 && !refreshedForRequest) {
          lastRefresh.current = { load, attempt, revision };
          const refreshed = await refresh().catch(() => null);
          // A new access token starts a new effect, scoped to that session.
          if (refreshed && refreshed.accessToken !== token) return;
        }
        if (!cancelled) {
          setResult({ ...request, data: null, error: failure instanceof Error ? failure : new Error("Request failed") });
```

Cleanup stops stale results from updating state. Prior data can remain visible during reload when the loader and token match.

[use-api-resource.ts · L49–54](../../nextjsfrontend/lib/use-api-resource.ts#L49-L54)

```ts
    return () => { cancelled = true; };
  }, [accessToken, attempt, load, refresh, revision]);

  const current = result && result.load === load && result.accessToken === accessToken && result.attempt === attempt && result.revision === revision ? result : null;
  const previous = result?.load === load && result.accessToken === accessToken ? result : null;
  return { data: current ? current.data : previous?.data ?? null, error: current?.error ?? null, isLoading: Boolean(accessToken && !current), reload };
```

## Check the outcome

Compare two revisions under one token and then change the token. Expect previous data to require matching identity. Ignoring a result does not itself abort network traffic.

Related · [How are existing sessions checked during key rotation?](keyring.md)

---

Previous · [How does a keyboard user find the active screen?](navigation.md) · Next · [Why does a busy terminal get HTTP 429?](throttling.md)
