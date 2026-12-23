type Entry = {
  path: string;
  pending?: Promise<unknown>;
  value?: { data: unknown; expiresAt: number };
};

const entries = new Map<string, Entry>();
const freshnessMs = 30_000;
const maxEntries = 150;

export function readResource<T>(scope: string, path: string, load: () => Promise<T>): Promise<T> {
  const key = JSON.stringify([scope, path]);
  const existing = entries.get(key);
  if (existing?.pending) return existing.pending as Promise<T>;
  if (existing?.value && existing.value.expiresAt > Date.now()) {
    return Promise.resolve(existing.value.data as T);
  }

  entries.delete(key);
  if (entries.size >= maxEntries) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) entries.delete(oldest);
  }
  const entry: Entry = { path };
  const pending = Promise.resolve().then(load).then(
    (data) => {
      entry.pending = undefined;
      entry.value = { data, expiresAt: Date.now() + freshnessMs };
      return data;
    },
    (error: unknown) => {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    },
  );
  entry.pending = pending;
  entries.set(key, entry);
  return pending;
}

export function clearResourceCache(...paths: string[]): void {
  if (!paths.length) {
    entries.clear();
    return;
  }
  // The product list includes stock, so it is as old as the stock is.
  if (paths.includes("/inventory-stock")) paths = [...paths, "/products"];
  for (const [key, entry] of entries) {
    if (paths.some((path) => entry.path === path || entry.path.startsWith(`${path}?`) || entry.path.startsWith(`${path}/`))) {
      entries.delete(key);
    }
  }
}
