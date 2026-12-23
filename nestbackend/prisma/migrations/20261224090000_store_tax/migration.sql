-- Tax settings that new orders start with. The defaults keep the way every store worked.
ALTER TABLE "Store"
  ADD COLUMN "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN "taxInclusive" BOOLEAN NOT NULL DEFAULT false;

-- Whether the tax of this sale was part of its prices, so a new setting does not change old sales.
ALTER TABLE "SalesOrder" ADD COLUMN "taxInclusive" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Store"
  ADD CONSTRAINT "Store_taxRate_check" CHECK ("taxRate" >= 0 AND "taxRate" <= 100);
