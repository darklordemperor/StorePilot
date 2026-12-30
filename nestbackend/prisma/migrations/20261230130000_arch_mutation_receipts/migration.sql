CREATE TABLE "MutationReceipt" (
    "scope" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "response" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "MutationReceipt_pkey" PRIMARY KEY ("scope")
);
CREATE INDEX "MutationReceipt_expiresAt_idx" ON "MutationReceipt"("expiresAt");
