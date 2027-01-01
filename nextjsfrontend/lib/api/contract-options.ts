type WireOptions = {
  path?: Record<string, string | number>;
  query?: Record<string, unknown>;
  body?: unknown;
};

export function contractOptions(route: string, method: string, input: WireOptions) {
  const url = route.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = input.path?.[key];
    if (value === undefined || value === "" || value === "." || value === "..") {
      throw new Error("Invalid path parameter " + key);
    }
    return encodeURIComponent(value);
  });
  const params = new URLSearchParams();
  for (const [key, raw] of Object.entries(input.query ?? {})) {
    const value = key === "search" && typeof raw === "string" ? raw.trim() : raw;
    if (value === undefined || value === null || value === "") continue;
    for (const item of Array.isArray(value) ? value : [value]) params.append(key, String(item));
  }
  return {
    url: url + (params.size ? "?" + params.toString() : ""),
    method: method.toUpperCase(),
    body: input.body === undefined ? undefined : JSON.stringify(input.body),
  };
}
