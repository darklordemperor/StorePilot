-- Composite indexes for tenant-scoped date-range, keyset pagination, and status queries
CREATE INDEX IF NOT EXISTS "Expense_storeId_incurredAt_id_idx" ON "Expense"("storeId", "incurredAt" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "Expense_branchId_incurredAt_id_idx" ON "Expense"("branchId", "incurredAt" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "CashShift_branchId_openedAt_id_idx" ON "CashShift"("branchId", "openedAt" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "CashShift_status_openedAt_idx" ON "CashShift"("status", "openedAt" DESC);
CREATE INDEX IF NOT EXISTS "SalesOrder_storeId_status_createdAt_id_idx" ON "SalesOrder"("storeId", "status", "createdAt" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "SalesOrder_branchId_createdAt_id_idx" ON "SalesOrder"("branchId", "createdAt" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "Product_storeId_archivedAt_name_idx" ON "Product"("storeId", "archivedAt", "name");
CREATE INDEX IF NOT EXISTS "StockMovement_branchId_createdAt_id_idx" ON "StockMovement"("branchId", "createdAt" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "ActivityEvent_storeId_createdAt_id_idx" ON "ActivityEvent"("storeId", "createdAt" DESC, "id" DESC);
