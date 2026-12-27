-- Carts that were put aside, shared by the registers of a branch.
CREATE TABLE "HeldCart" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "createdById" TEXT,
  "label" TEXT NOT NULL,
  "form" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HeldCart_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "HeldCart_storeId_createdAt_idx" ON "HeldCart"("storeId", "createdAt");
CREATE INDEX "HeldCart_branchId_createdAt_idx" ON "HeldCart"("branchId", "createdAt");
CREATE INDEX "HeldCart_createdById_idx" ON "HeldCart"("createdById");

ALTER TABLE "HeldCart" ADD CONSTRAINT "HeldCart_storeId_fkey"
  FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HeldCart" ADD CONSTRAINT "HeldCart_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HeldCart" ADD CONSTRAINT "HeldCart_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
