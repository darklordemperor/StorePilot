import { request, toQueryString } from "./client";
import type { PaginationQuery, ActivityQuery } from "./queries.types";
import type {
  ApiErrorLogEntry,
  ActivityEvent,
  WebhookEndpoint,
  WebhookDelivery,
  DailyDigestResponse,
  SendDailyDigestResponse,
  DailyDigestConfig,
  DailyDigestLog,
  RotatedWebhookSecret,
  ApiKeyRecord,
  CreateApiKeyInput,
  CreatedApiKey,
  RotatedApiKey,
  SystemHealthStatus,
} from "./operations.types";

export const operationsApi = {
  activity(accessToken: string, query: ActivityQuery) {
    return request<{ events: ActivityEvent[]; hasMore: boolean }>(`/activity${toQueryString(query)}`, {
      accessToken,
      cacheRead: false,
      cache: "no-store",
    });
  },
  apiErrors(accessToken: string, query?: { errorId?: string; statusCode?: number; limit?: number }) {
    const params = new URLSearchParams();
    if (query?.errorId?.trim()) params.set("errorId", query.errorId.trim());
    if (query?.statusCode !== undefined) params.set("statusCode", String(query.statusCode));
    if (query?.limit !== undefined) params.set("limit", String(query.limit));
    const qs = params.toString();
    return request<{ entries: ApiErrorLogEntry[] }>(`/activity/errors${qs ? `?${qs}` : ""}`, {
      accessToken,
      cacheRead: false,
      cache: "no-store",
    });
  },
  webhooks(accessToken: string, query?: PaginationQuery) {
    return request<WebhookEndpoint[]>(`/webhooks${toQueryString(query)}`, { accessToken });
  },
  createWebhook(
    accessToken: string,
    input: { storeId: string; url: string; events: string[]; secret?: string },
  ) {
    return request<WebhookEndpoint & { secret: string }>("/webhooks", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  updateWebhook(
    accessToken: string,
    id: string,
    input: { url?: string; events?: string[]; isActive?: boolean },
  ) {
    return request<WebhookEndpoint>(`/webhooks/${id}`, {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  deleteWebhook(accessToken: string, id: string) {
    return request<{ id: string }>(`/webhooks/${id}`, { method: "DELETE", accessToken });
  },
  webhookDeliveries(accessToken: string, id: string) {
    return request<WebhookDelivery[]>(`/webhooks/${id}/deliveries`, { accessToken, cacheRead: false });
  },
  retryWebhookDelivery(accessToken: string, deliveryId: string) {
    return request<WebhookDelivery>(`/webhooks/deliveries/${deliveryId}/retry`, {
      method: "POST",
      accessToken,
    });
  },
  rotateWebhookSecret(accessToken: string, id: string) {
    return request<RotatedWebhookSecret>(`/webhooks/${id}/rotate-secret`, {
      method: "POST",
      accessToken,
    });
  },
  apiKeys(accessToken: string, query?: PaginationQuery) {
    return request<ApiKeyRecord[]>(`/api-keys${toQueryString(query)}`, { accessToken });
  },
  createApiKey(accessToken: string, input: CreateApiKeyInput) {
    return request<CreatedApiKey>("/api-keys", {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  rotateApiKey(accessToken: string, id: string, input?: { expiresInDays?: number }) {
    return request<RotatedApiKey>(`/api-keys/${id}/rotate`, {
      method: "POST",
      accessToken,
      body: JSON.stringify(input ?? {}),
    });
  },
  revokeApiKey(accessToken: string, id: string) {
    return request<ApiKeyRecord>(`/api-keys/${id}`, {
      method: "DELETE",
      accessToken,
    });
  },
  systemHealth(accessToken: string) {
    return request<SystemHealthStatus>("/health/system", { accessToken, cacheRead: false });
  },
  retryDlqJob(accessToken: string, id: string) {
    return request<{ retried: boolean; id: string }>(`/health/dlq/${encodeURIComponent(id)}/retry`, {
      method: "POST",
      accessToken,
    });
  },
  clearDlq(accessToken: string) {
    return request<{ cleared: number }>("/health/dlq", { method: "DELETE", accessToken });
  },
  clearBackendCache(accessToken: string) {
    return request<{ cleared: boolean }>("/health/cache/clear", { method: "POST", accessToken });
  },
  dailyDigest(accessToken: string, storeId?: string) {
    return request<DailyDigestResponse>(
      `/notifications/daily-digest${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ""}`,
      {
        accessToken,
        cacheRead: false,
      },
    );
  },
  sendDailyDigest(accessToken: string, storeId?: string) {
    return request<SendDailyDigestResponse>(
      `/notifications/daily-digest/send${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ""}`,
      {
        method: "POST",
        accessToken,
      },
    );
  },
  dailyDigestConfig(accessToken: string, storeId?: string) {
    return request<DailyDigestConfig>(
      `/notifications/daily-digest/config${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ""}`,
      { accessToken, cacheRead: false },
    );
  },
  updateDailyDigestConfig(
    accessToken: string,
    input: { storeId: string; enabled: boolean; intervalHours: number },
  ) {
    return request<DailyDigestConfig>("/notifications/daily-digest/config", {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(input),
    });
  },
  dailyDigestLogs(accessToken: string, storeId?: string) {
    return request<DailyDigestLog[]>(
      `/notifications/daily-digest/logs${storeId ? `?storeId=${encodeURIComponent(storeId)}` : ""}`,
      { accessToken, cacheRead: false },
    );
  },
};
