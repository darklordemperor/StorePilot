-- AlterTable: Dual-secret grace period for WebhookEndpoint rotation
ALTER TABLE "WebhookEndpoint"
  ADD COLUMN "previousSecret" TEXT,
  ADD COLUMN "previousSecretExpiresAt" TIMESTAMPTZ(3);

-- CreateTable: Store-scoped hashed API keys for automated integrations
CREATE TABLE "ApiKey" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "keyPrefix" TEXT NOT NULL,
  "keyHash" TEXT NOT NULL,
  "scopes" TEXT[] NOT NULL,
  "lastUsedAt" TIMESTAMPTZ(3),
  "expiresAt" TIMESTAMPTZ(3),
  "revokedAt" TIMESTAMPTZ(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ApiKey_keyHash_key" ON "ApiKey"("keyHash");
CREATE INDEX "ApiKey_storeId_revokedAt_idx" ON "ApiKey"("storeId", "revokedAt");
CREATE INDEX "ApiKey_keyPrefix_idx" ON "ApiKey"("keyPrefix");

ALTER TABLE "ApiKey"
  ADD CONSTRAINT "ApiKey_storeId_fkey"
  FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
