/** One in-flight promise per browser runtime, including rejected attempts. */
export function shareRefresh<T>(renew: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => {
    pending ??= renew().finally(() => { pending = undefined; });
    return pending;
  };
}

/** The cookie stays in the browser. Only lock ownership crosses tabs. */
export async function withSessionLock<T>(work: () => Promise<T>): Promise<T> {
  return navigator.locks
    ? await navigator.locks.request("storepilot.session", work)
    : work();
}
