-- The defaults keep the rate that every store had: 1 point per 10 spent, worth 1.
ALTER TABLE "Store"
  ADD COLUMN "pointsEarnAmount" DECIMAL(18,2) NOT NULL DEFAULT 10,
  ADD COLUMN "pointValue" DECIMAL(18,2) NOT NULL DEFAULT 1;

-- What a point took off this sale, so a new rate does not change old sales.
ALTER TABLE "SalesOrder"
  ADD COLUMN "pointValue" DECIMAL(18,2) NOT NULL DEFAULT 1;

ALTER TABLE "Store"
  ADD CONSTRAINT "Store_pointsEarnAmount_check" CHECK ("pointsEarnAmount" >= 0),
  ADD CONSTRAINT "Store_pointValue_check" CHECK ("pointValue" > 0);
