-- AlterTable
ALTER TABLE "SalesOrder" ADD COLUMN     "manualDiscount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- Fill both columns for existing orders, so their drafts can be priced again.
UPDATE "SalesOrder" o
SET "manualDiscount" = GREATEST(0, o."discountAmount" - o."pointsRedeemed" - COALESCE((
  SELECT CASE
    WHEN p."type" = 'PERCENTAGE' THEN ROUND(o."subtotal" * p."value" / 100, 2)
    ELSE LEAST(p."value", o."subtotal")
  END
  FROM "PromoCode" p WHERE p."id" = o."promoCodeId"
), 0))
WHERE o."discountAmount" > 0;

-- Tax was rounded to cents, so pick the simplest rate that gives the same amount.
UPDATE "SalesOrder" o
SET "taxRate" = LEAST(100, CASE
  WHEN ROUND(t.taxable * ROUND(t.rate, 0) / 100, 2) = o."taxAmount" THEN ROUND(t.rate, 0)
  WHEN ROUND(t.taxable * ROUND(t.rate, 1) / 100, 2) = o."taxAmount" THEN ROUND(t.rate, 1)
  ELSE ROUND(t.rate, 2)
END)
FROM (
  SELECT "id", "subtotal" - "discountAmount" AS taxable,
    "taxAmount" * 100 / ("subtotal" - "discountAmount") AS rate
  FROM "SalesOrder"
  WHERE "taxAmount" > 0 AND "subtotal" > "discountAmount"
) t
WHERE t."id" = o."id";
