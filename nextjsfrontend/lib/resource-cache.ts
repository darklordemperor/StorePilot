import { invalidationPathsForMutation, mutationGroup } from "./live-events.ts";

type Entry = {
  path: string;
  pending?: Promise<unknown>;
  value?: { data: unknown; expiresAt: number };
};

const entries = new Map<string, Entry>();
function freshnessMs(path: string) {
  const resource = path.split("?")[0];
  if (resource === "/categories" || resource === "/stores") return 300_000;
  if (resource === "/statistics" || resource.startsWith("/statistics/")) return 15_000;
  return 30_000;
}

// Broadcast only invalidation, never session tokens, search terms or response data.
const updates = typeof window !== "undefined" && typeof window.BroadcastChannel === "function"
  ? new window.BroadcastChannel("storepilot-resource-invalidations") : null;
function invalidateGroup(group: string) {
  const paths = invalidationPathsForMutation(group);
  if (paths.length) clearResourceCache(...paths);
}

if (updates) updates.onmessage = ({ data }) => {
  if (data === "invalidate") entries.clear(); // Tabs running the previous deployment.
  else if (typeof data === "string" && data === mutationGroup(data)) invalidateGroup(data);
};

export function notifyResourceMutation(path: string) {
  const group = mutationGroup(path);
  if (!group) return;
  invalidateGroup(group);
  updates?.postMessage(group);
}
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
      entry.value = { data, expiresAt: Date.now() + freshnessMs(path) };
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
