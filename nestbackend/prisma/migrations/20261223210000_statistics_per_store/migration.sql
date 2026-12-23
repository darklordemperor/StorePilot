-- Keep daily statistics for each store.
ALTER TABLE "BusinessStatistic" ADD COLUMN "storeId" TEXT;

-- Older rows are totals of all stores. With a single store they are its own;
-- otherwise they stay without a store and only count in the total of all stores.
UPDATE "BusinessStatistic"
SET "storeId" = (SELECT "id" FROM "Store" LIMIT 1)
WHERE (SELECT COUNT(*) FROM "Store") = 1;

DROP INDEX "BusinessStatistic_date_key";
CREATE UNIQUE INDEX "BusinessStatistic_storeId_date_key" ON "BusinessStatistic"("storeId", "date");
ALTER TABLE "BusinessStatistic" ADD CONSTRAINT "BusinessStatistic_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
