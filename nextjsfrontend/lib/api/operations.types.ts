import type { AuthResponse } from "../auth";
import type { ExecutiveSummary } from "./reports.types";

export type AuthSession = {
  id: string;
  familyId: string;
  createdAt: string;
  expiresAt: string;
};

export type ApiErrorLogEntry = {
  id: string;
  timestamp: string;
  code: string;
  statusCode: number;
  method: string;
  route: string | null;
  userId: string | null;
};

export type ActivityEvent = {
  id: string;
  action:
    | "SALE_CREATED"
    | "SALE_COMPLETED"
    | "SALE_EDITED"
    | "SALE_CANCELLED"
    | "SALE_DELETED"
    | "REFUND_ISSUED"
    | "TRANSFER_REQUESTED"
    | "TRANSFER_APPROVED"
    | "TRANSFER_RECEIVED"
    | "TRANSFER_CANCELLED"
    | "STOCK_ADJUSTED"
    | "USER_ROLE_CHANGED"
    | "USER_BANNED"
    | "USER_UNBANNED"
    | "USER_DELETED"
    | "PURCHASE_ORDERED"
    | "PURCHASE_RECEIVED"
    | "PURCHASE_CANCELLED"
    | "STOCK_COUNT_RECONCILED"
    | "STOCK_COUNT_RECOUNT_REQUESTED"
    | "PRODUCT_ARCHIVED"
    | "BRANCH_ARCHIVED"
    | "SUPPLIER_ARCHIVED"
    | "PRODUCT_RESTORED"
    | "BRANCH_RESTORED"
    | "SUPPLIER_RESTORED"
    | "CASH_SHIFT_OPENED"
    | "CASH_SHIFT_CLOSED"
    | "CASH_SHIFT_MOVEMENT_RECORDED"
    | "CASH_SHIFT_REVIEWED"
    | "PROMO_CODE_CREATED"
    | "PROMO_CODE_UPDATED"
    | "PROMO_CODE_DELETED"
    | "LOYALTY_POINTS_ADJUSTED"
    | "EXPENSE_CREATED"
    | "EXPENSE_UPDATED"
    | "EXPENSE_DELETED";
  subjectId: string;
  subjectLabel: string;
  actorId: string | null;
  actorName: string | null;
  branchName: string | null;
  destinationName: string | null;
  relatedId: string | null;
  amount: string | null;
  quantity: number | null;
  note: string | null;
  previousRole: AuthResponse["user"]["role"] | null;
  newRole: AuthResponse["user"]["role"] | null;
  createdAt: string;
};

export type WebhookEndpoint = {
  id: string;
  storeId: string;
  url: string;
  events: string[];
  isActive: boolean;
  createdAt: string;
};

export type WebhookDelivery = {
  id: string;
  webhookEndpointId: string;
  event: string;
  statusCode: number | null;
  responseBody: string | null;
  success: boolean;
  attempts: number;
  createdAt: string;
};

export type DailyDigestResponse = {
  generatedAt: string;
  storeId: string | null;
  summary: ExecutiveSummary;
  alerts: {
    total: number;
    lowStockCount: number;
    pendingTransfers: number;
    pendingStockCounts: number;
    cashVarianceShifts: number;
  };
};

export type SendDailyDigestResponse = {
  sent: boolean;
  transport: string;
  webhookDeliveries: number;
  digest: DailyDigestResponse;
};

export type DailyDigestConfig = {
  id?: string;
  storeId: string | null;
  enabled: boolean;
  intervalHours: number;
  lastSentAt: string | null;
};

export type DailyDigestLog = {
  id: string;
  storeId: string | null;
  transport: string;
  webhookDeliveries: number;
  netSales: string;
  netProfit: string;
  alertTotal: number;
  status: string;
  createdAt: string;
};

export type RotatedWebhookSecret = {
  id: string;
  storeId: string;
  url: string;
  secret: string;
  previousSecretExpiresAt: string;
  updatedAt: string;
};

export type ApiKeyRecord = {
  id: string;
  storeId: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CreateApiKeyInput = {
  storeId: string;
  name: string;
  scopes: string[];
  expiresInDays?: number;
};

export type CreatedApiKey = ApiKeyRecord & {
  apiKey: string;
};

export type RotatedApiKey = ApiKeyRecord & {
  rotatedFromId: string;
  apiKey: string;
};

export type DeadLetterJob = {
  id: string;
  name: string;
  error: string;
  attempts: number;
  failedAt: string;
};

export type SystemHealthStatus = {
  status: string;
  database: string;
  uptime: number;
  responseTimeMs: number;
  memoryRssMb: number;
  nodeVersion: string;
  redisConfigured: boolean;
  cache?: { size: number; maxEntries: number; hits: number; misses: number; backend?: string };
  queue?: {
    queued: number;
    active: number;
    completed: number;
    failed: number;
    deadLetters: number;
    concurrency: number;
  };
  deadLetters: DeadLetterJob[];
  timestamp: string;
};

export type TotpSetupResponse = {
  secret: string;
  otpauthUri: string;
  totpEnabled: boolean;
};
