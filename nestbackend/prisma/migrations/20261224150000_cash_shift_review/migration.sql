-- A manager can mark a shift whose cash did not match as reviewed.
ALTER TYPE "ActivityAction" ADD VALUE 'CASH_SHIFT_REVIEWED';

ALTER TABLE "CashShift"
  ADD COLUMN "reviewedAt" TIMESTAMPTZ(3),
  ADD COLUMN "reviewedById" TEXT,
  ADD COLUMN "reviewNote" TEXT;

ALTER TABLE "CashShift" ADD CONSTRAINT "CashShift_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
