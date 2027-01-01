import { ensureSuccess } from "../api-error.ts";
import { notifyResourceMutation, readResource } from "../resource-cache.ts";

import type { CustomerDirectoryQuery, ActivityQuery } from "./queries.types";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api";
export const API_BASE_URL = API_URL;

export function resolveProductImageUrl(imageUrl?: string | null): string | null {
  if (!imageUrl) return null;
  if (imageUrl.startsWith("/api/")) {
    return `${API_BASE_URL.replace(/\/api\/?$/, "")}${imageUrl}`;
  }
  return imageUrl;
}

type ApiOptions = RequestInit & {
  validate?: (value: unknown) => void;
  accessToken?: string;
  cacheRead?: boolean;
};

type AnyQuery = CustomerDirectoryQuery &
  ActivityQuery & {
    status?: string;
    view?: string;
    categoryId?: string;
    usableAs?: string;
    productId?: string;
    needsReview?: boolean;
  };

export function toQueryString(query?: AnyQuery): string {
  if (!query) return "";
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.search?.trim()) params.set("search", query.search.trim());
  if (query.storeId) params.set("storeId", query.storeId);
  if (query.branchId) params.set("branchId", query.branchId);
  if (query.status) params.set("status", query.status);
  if (query.view) params.set("view", query.view);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.usableAs) params.set("usableAs", query.usableAs);
  if (query.productId) params.set("productId", query.productId);
  if (query.segmentId) params.set("segmentId", query.segmentId);
  if (query.category) params.set("category", query.category);
  if (query.startDate) params.set("startDate", query.startDate);
  if (query.endDate) params.set("endDate", query.endDate);
  if (query.needsReview) params.set("needsReview", "true");
  const str = params.toString();
  return str ? `?${str}` : "";
}

export function request<T>(
  path: string,
  { accessToken, cacheRead = true, validate, ...options }: ApiOptions = {},
): Promise<T> {
  const load = async () => {
    const payload = await fetchResource<T>(path, options, accessToken);
    validate?.(payload);
    return payload;
  };
  return accessToken && cacheRead && !options.signal && (!options.method || options.method === "GET")
    ? readResource(accessToken, path, load)
    : load();
}

async function fetchResource<T>(path: string, options: RequestInit, accessToken?: string): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");

  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  // Propagate only random IDs. The server controls sampling.
  if (typeof window !== "undefined" && !headers.has("traceparent")) {
    const hex = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    headers.set("traceparent", "00-" + hex.slice(0, 32) + "-" + hex.slice(32) + "-00");
  }
  const started = performance.now();
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  }).finally(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("storepilot:fetch", { detail: performance.now() - started }));
    }
  });

  await ensureSuccess(response);
  const payload: unknown = await response.json().catch(() => null);

  if (accessToken && options.method && options.method !== "GET") {
    notifyResourceMutation(path);
  }
  return payload as T;
}
