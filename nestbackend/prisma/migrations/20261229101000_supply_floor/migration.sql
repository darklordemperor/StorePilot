ALTER TABLE "StockTransferLine" ADD COLUMN "reserveFloor" INTEGER CHECK ("reserveFloor" >= 0);
