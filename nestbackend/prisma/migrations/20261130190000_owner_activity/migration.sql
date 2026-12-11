BEGIN;

CREATE TYPE "ActivityAction" AS ENUM (
    'SALE_CREATED', 'SALE_COMPLETED', 'SALE_EDITED', 'SALE_CANCELLED', 'SALE_DELETED',
    'REFUND_ISSUED', 'TRANSFER_REQUESTED', 'TRANSFER_APPROVED', 'TRANSFER_RECEIVED',
    'TRANSFER_CANCELLED', 'STOCK_ADJUSTED', 'USER_ROLE_CHANGED'
);

CREATE TABLE "ActivityEvent" (
    "id" TEXT NOT NULL,
    "action" "ActivityAction" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "subjectLabel" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT,
    "storeId" TEXT,
    "branchId" TEXT,
    "destinationId" TEXT,
    "branchName" TEXT,
    "destinationName" TEXT,
    "relatedId" TEXT,
    "amount" DECIMAL(65,30),
    "quantity" INTEGER,
    "note" TEXT,
    "previousRole" "Role",
    "newRole" "Role",
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ActivityEvent_pkey" PRIMARY KEY ("id")
);

-- Snapshot labels on insert so the event survives renames and deletions.
CREATE FUNCTION storepilot_activity_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."actorId" IS NOT NULL THEN
        SELECT "name" INTO NEW."actorName" FROM "User" WHERE "id" = NEW."actorId";
    END IF;
    IF NEW."branchId" IS NOT NULL THEN
        SELECT "storeId", "name" INTO NEW."storeId", NEW."branchName"
        FROM "Branch" WHERE "id" = NEW."branchId";
    END IF;
    IF NEW."destinationId" IS NOT NULL THEN
        SELECT "name" INTO NEW."destinationName" FROM "Branch" WHERE "id" = NEW."destinationId";
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER activity_snapshot_before_insert
BEFORE INSERT ON "ActivityEvent" FOR EACH ROW EXECUTE FUNCTION storepilot_activity_snapshot();

-- These sources already carry the exact actor and event time. Their triggers
-- participate in the transaction that writes the refund, transfer, or ledger.
CREATE FUNCTION storepilot_audit_refund() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO "ActivityEvent" ("id", "action", "subjectId", "subjectLabel", "relatedId",
                                 "actorId", "branchId", "amount", "createdAt")
    VALUES (gen_random_uuid()::text, 'REFUND_ISSUED', NEW."id", NEW."orderNumber", NEW."salesOrderId",
            NEW."userId", NEW."branchId", NEW."amount", NEW."createdAt");
    RETURN NEW;
END;
$$;

CREATE TRIGGER activity_refund_after_insert
AFTER INSERT ON "SalesRefund" FOR EACH ROW EXECUTE FUNCTION storepilot_audit_refund();

CREATE FUNCTION storepilot_audit_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD."status" = NEW."status" THEN
        RETURN NEW;
    END IF;
    INSERT INTO "ActivityEvent" ("id", "action", "subjectId", "subjectLabel", "actorId",
                                 "branchId", "destinationId", "createdAt")
    SELECT gen_random_uuid()::text, event.action, NEW."id", NEW."id", event.actor,
           NEW."sourceBranchId", NEW."destinationBranchId", event.occurred
    FROM (VALUES
        ('TRANSFER_REQUESTED'::"ActivityAction", 'REQUESTED'::"StockTransferStatus", NEW."requestedById", NEW."createdAt"),
        ('TRANSFER_APPROVED', 'APPROVED', NEW."approvedById", NEW."approvedAt"),
        ('TRANSFER_RECEIVED', 'RECEIVED', NEW."receivedById", NEW."receivedAt"),
        ('TRANSFER_CANCELLED', 'CANCELLED', NEW."cancelledById", NEW."cancelledAt")
    ) AS event(action, status, actor, occurred)
    WHERE event.status = NEW."status" AND event.occurred IS NOT NULL;
    RETURN NEW;
END;
$$;

CREATE TRIGGER activity_transfer_after_change
AFTER INSERT OR UPDATE OF "status" ON "StockTransfer"
FOR EACH ROW EXECUTE FUNCTION storepilot_audit_transfer();

CREATE FUNCTION storepilot_audit_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO "ActivityEvent" ("id", "action", "subjectId", "subjectLabel", "relatedId",
                                 "actorId", "branchId", "quantity", "note", "createdAt")
    SELECT gen_random_uuid()::text, 'STOCK_ADJUSTED', NEW."id", product."name",
           COALESCE(NEW."stockCountId", NEW."productId"), NEW."userId", NEW."branchId",
           NEW."quantity", NEW."note", NEW."createdAt" AT TIME ZONE 'UTC'
    FROM "Product" AS product WHERE product."id" = NEW."productId";
    RETURN NEW;
END;
$$;

CREATE TRIGGER activity_adjustment_after_insert
AFTER INSERT ON "StockMovement" FOR EACH ROW WHEN (NEW."type" = 'ADJUSTMENT')
EXECUTE FUNCTION storepilot_audit_adjustment();

-- Backfill retained records. Sales transitions are sourced from attributable
-- ledger entries. Past edits and role changes have no equivalent source.
INSERT INTO "ActivityEvent" ("id", "action", "subjectId", "subjectLabel", "actorId", "branchId", "createdAt")
SELECT gen_random_uuid()::text, 'SALE_CREATED', orders."id", orders."orderNumber", orders."userId",
       orders."branchId", orders."createdAt" AT TIME ZONE 'UTC'
FROM "SalesOrder" AS orders
WHERE NOT EXISTS (
    SELECT 1 FROM "StockMovement" AS ledger
    WHERE ledger."salesOrderId" = orders."id" AND ledger."type" = 'SALE'
      AND ledger."note" IN ('Sales order ' || orders."orderNumber", 'Seed sale ' || orders."orderNumber")
);

WITH transitions AS (
    SELECT orders."id" AS order_id, orders."orderNumber", ledger."branchId", ledger."userId",
           ledger."createdAt", ledger."id" AS movement_id,
           CASE
               WHEN ledger."type" = 'SALE' AND ledger."note" IN (
                   'Sales order ' || orders."orderNumber",
                   'Approved sales order ' || orders."orderNumber",
                   'Seed sale ' || orders."orderNumber"
               ) THEN 'SALE_COMPLETED'::"ActivityAction"
               WHEN orders."status" = 'CANCELLED' AND ledger."note" = 'CANCELLED sales order ' || orders."orderNumber"
                   THEN 'SALE_CANCELLED'::"ActivityAction"
               WHEN orders."status" = 'REFUNDED' AND ledger."salesRefundId" IS NULL
                   AND ledger."note" = 'REFUNDED sales order ' || orders."orderNumber"
                   THEN 'REFUND_ISSUED'::"ActivityAction"
           END AS action,
           orders."totalAmount"
    FROM "SalesOrder" AS orders
    JOIN "StockMovement" AS ledger ON ledger."salesOrderId" = orders."id"
    WHERE ledger."type" IN ('SALE', 'RETURN')
      AND ledger."stockTransferId" IS NULL AND ledger."purchaseReceiptId" IS NULL
)
INSERT INTO "ActivityEvent" ("id", "action", "subjectId", "subjectLabel", "actorId", "branchId", "createdAt", "amount")
SELECT DISTINCT ON (order_id, action) gen_random_uuid()::text, action, order_id, "orderNumber",
       "userId", "branchId", "createdAt" AT TIME ZONE 'UTC',
       CASE WHEN action IN ('SALE_COMPLETED', 'REFUND_ISSUED') THEN "totalAmount" END
FROM transitions WHERE action IS NOT NULL
ORDER BY order_id, action, "createdAt", movement_id;

INSERT INTO "ActivityEvent" ("id", "action", "subjectId", "subjectLabel", "relatedId",
                             "actorId", "branchId", "amount", "createdAt")
SELECT gen_random_uuid()::text, 'REFUND_ISSUED', "id", "orderNumber", "salesOrderId",
       "userId", "branchId", "amount", "createdAt" FROM "SalesRefund";

INSERT INTO "ActivityEvent" ("id", "action", "subjectId", "subjectLabel", "actorId",
                             "branchId", "destinationId", "createdAt")
SELECT gen_random_uuid()::text, event.action, transfer."id", transfer."id", event.actor,
       transfer."sourceBranchId", transfer."destinationBranchId", event.occurred
FROM "StockTransfer" AS transfer
CROSS JOIN LATERAL (VALUES
    ('TRANSFER_REQUESTED'::"ActivityAction", transfer."requestedById", transfer."createdAt"),
    ('TRANSFER_APPROVED', transfer."approvedById", transfer."approvedAt"),
    ('TRANSFER_RECEIVED', transfer."receivedById", transfer."receivedAt"),
    ('TRANSFER_CANCELLED', transfer."cancelledById", transfer."cancelledAt")
) AS event(action, actor, occurred)
WHERE event.occurred IS NOT NULL;

INSERT INTO "ActivityEvent" ("id", "action", "subjectId", "subjectLabel", "relatedId",
                             "actorId", "branchId", "quantity", "note", "createdAt")
SELECT gen_random_uuid()::text, 'STOCK_ADJUSTED', ledger."id", product."name",
       COALESCE(ledger."stockCountId", ledger."productId"), ledger."userId", ledger."branchId",
       ledger."quantity", ledger."note", ledger."createdAt" AT TIME ZONE 'UTC'
FROM "StockMovement" AS ledger JOIN "Product" AS product ON product."id" = ledger."productId"
WHERE ledger."type" = 'ADJUSTMENT';

CREATE INDEX "ActivityEvent_createdAt_id_idx" ON "ActivityEvent"("createdAt", "id");
CREATE INDEX "ActivityEvent_action_createdAt_id_idx" ON "ActivityEvent"("action", "createdAt", "id");

COMMIT;
