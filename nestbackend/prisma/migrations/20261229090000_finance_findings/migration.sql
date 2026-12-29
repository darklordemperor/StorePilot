-- CreateTable
CREATE TABLE "FinanceScan" (
    "storeId" TEXT NOT NULL,
    "lastSuccess" TIMESTAMPTZ(3) NOT NULL,
    "driftCount" INTEGER NOT NULL,
    "truncated" BOOLEAN NOT NULL,

    CONSTRAINT "FinanceScan_pkey" PRIMARY KEY ("storeId")
);

-- CreateTable
CREATE TABLE "FinanceFinding" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL DEFAULT '',
    "code" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "expected" TEXT,
    "actual" TEXT,
    "firstSeen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clearedAt" TIMESTAMPTZ(3),
    "reviewedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "FinanceFinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceReview" (
    "id" TEXT NOT NULL,
    "findingId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "expected" TEXT,
    "actual" TEXT,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinanceReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinanceFinding_storeId_lastSeen_id_idx" ON "FinanceFinding"("storeId", "lastSeen", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceFinding_storeId_branchId_code_subject_key" ON "FinanceFinding"("storeId", "branchId", "code", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceReview_findingId_version_key" ON "FinanceReview"("findingId", "version");

-- AddForeignKey
ALTER TABLE "FinanceScan" ADD CONSTRAINT "FinanceScan_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceFinding" ADD CONSTRAINT "FinanceFinding_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceReview" ADD CONSTRAINT "FinanceReview_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "FinanceFinding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
