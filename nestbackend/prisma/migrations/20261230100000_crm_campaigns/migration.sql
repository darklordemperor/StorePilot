ALTER TABLE "Customer" ADD COLUMN "marketingOptIn" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN "consentAt" TIMESTAMPTZ(3);
ALTER TABLE "PromoCode" ADD COLUMN personal BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "CrmCampaign" (
 id TEXT PRIMARY KEY, "storeId" TEXT NOT NULL REFERENCES "Store"(id) ON DELETE CASCADE ON UPDATE CASCADE,
 name TEXT NOT NULL, segment TEXT NOT NULL, "startsAt" TIMESTAMPTZ(3) NOT NULL, "endsAt" TIMESTAMPTZ(3) NOT NULL,
 budget NUMERIC(18,2) NOT NULL, cost NUMERIC(18,2) NOT NULL, discount NUMERIC(18,2) NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CrmCampaign_storeId_createdAt_idx" ON "CrmCampaign"("storeId","createdAt");
CREATE TABLE "CrmMember" (
 "campaignId" TEXT NOT NULL REFERENCES "CrmCampaign"(id) ON DELETE CASCADE ON UPDATE CASCADE,
 "customerId" TEXT NOT NULL REFERENCES "Customer"(id) ON DELETE CASCADE ON UPDATE CASCADE,
 "promoId" TEXT, PRIMARY KEY ("campaignId","customerId")
);
CREATE UNIQUE INDEX "CrmMember_promoId_key" ON "CrmMember"("promoId");
CREATE INDEX "CrmMember_customerId_idx" ON "CrmMember"("customerId");
