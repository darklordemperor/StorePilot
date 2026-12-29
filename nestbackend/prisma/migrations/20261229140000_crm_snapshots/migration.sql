CREATE TABLE "CustomerSegmentSnapshot" (
  "customerId" TEXT NOT NULL REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "until" TEXT NOT NULL,
  "policy" TEXT NOT NULL,
  "path" TEXT[],
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("customerId","until","policy")
);
CREATE INDEX "CustomerSegmentSnapshot_customerId_createdAt_idx" ON "CustomerSegmentSnapshot"("customerId","createdAt");
