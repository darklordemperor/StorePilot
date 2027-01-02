/** One in-flight promise per browser runtime, including rejected attempts. */
export function shareRefresh<T>(renew: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => {
    pending ??= renew().finally(() => { pending = undefined; });
    return pending;
  };
}
