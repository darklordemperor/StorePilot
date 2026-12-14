-- CreateTable
CREATE TABLE "DailyDigestConfig" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "intervalHours" INTEGER NOT NULL DEFAULT 24,
    "lastSentAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DailyDigestConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyDigestLog" (
    "id" TEXT NOT NULL,
    "storeId" TEXT,
    "transport" TEXT NOT NULL,
    "webhookDeliveries" INTEGER NOT NULL DEFAULT 0,
    "netSales" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netProfit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "alertTotal" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyDigestLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyDigestConfig_storeId_key" ON "DailyDigestConfig"("storeId");

-- CreateIndex
CREATE INDEX "DailyDigestLog_storeId_createdAt_idx" ON "DailyDigestLog"("storeId", "createdAt");

-- AddForeignKey
ALTER TABLE "DailyDigestConfig" ADD CONSTRAINT "DailyDigestConfig_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyDigestLog" ADD CONSTRAINT "DailyDigestLog_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE SET NULL ON UPDATE CASCADE;
