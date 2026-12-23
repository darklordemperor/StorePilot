-- Finds old rows to delete without reading the whole table.
CREATE INDEX "WebhookDelivery_createdAt_idx" ON "WebhookDelivery"("createdAt");
CREATE INDEX "DailyDigestLog_createdAt_idx" ON "DailyDigestLog"("createdAt");
