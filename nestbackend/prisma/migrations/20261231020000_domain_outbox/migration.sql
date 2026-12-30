CREATE TABLE "DomainEvent" (
 id BIGSERIAL PRIMARY KEY, aggregate TEXT NOT NULL, kind TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1, payload JSONB NOT NULL,
 created TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
 due TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
 attempts INTEGER NOT NULL DEFAULT 0, dead BOOLEAN NOT NULL DEFAULT false,
 delivered TIMESTAMPTZ(3), error TEXT
);
CREATE INDEX domain_ready ON "DomainEvent"(due,id) WHERE delivered IS NULL AND NOT dead;
CREATE INDEX domain_head ON "DomainEvent"(aggregate,id) WHERE delivered IS NULL;
CREATE TABLE "EventInbox" (
 consumer TEXT NOT NULL, event BIGINT NOT NULL REFERENCES "DomainEvent"(id) ON DELETE CASCADE,
 received TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(consumer,event)
);
CREATE TABLE "EventTotal" (kind TEXT PRIMARY KEY,total BIGINT NOT NULL);

-- Aggregate writes already lock their business rows. Serialize append as well
-- for append-only ledgers so a later ID cannot commit ahead of its predecessor.
CREATE FUNCTION append_domain_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  body JSONB := to_jsonb(NEW);
  stream TEXT := TG_ARGV[0] || ':' || coalesce(body->>TG_ARGV[1],NEW.id);
  event_kind TEXT := TG_ARGV[2];
BEGIN
  IF TG_TABLE_NAME='SalesOrder' THEN
    IF NEW.status NOT IN ('COMPLETED','CANCELLED') THEN RETURN NEW; END IF;
    event_kind:='SALE_' || NEW.status::text;
  ELSIF TG_TABLE_NAME='StockMovement' THEN
    stream:=stream||':'||NEW."productId";
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(stream, 731));
  INSERT INTO "DomainEvent"(aggregate,kind,payload)
  VALUES(stream,event_kind,jsonb_strip_nulls(jsonb_build_object(
    'source',NEW.id,'store',body->>'storeId','branch',body->>'branchId',
    'quantity',body->'quantity','points',body->'points','type',body->'type',
    'amount',coalesce(body->>'amount',body->>'totalAmount',body->>'countedCash'))));
  RETURN NEW;
END $$;
CREATE TRIGGER order_insert AFTER INSERT ON "SalesOrder" FOR EACH ROW EXECUTE FUNCTION append_domain_event('sale','id','sale');
CREATE TRIGGER order_transition AFTER UPDATE OF status ON "SalesOrder" FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION append_domain_event('sale','id','sale');
CREATE TRIGGER refund_event AFTER INSERT ON "SalesRefund" FOR EACH ROW EXECUTE FUNCTION append_domain_event('sale','salesOrderId','SALE_REFUNDED');
CREATE TRIGGER stock_event AFTER INSERT ON "StockMovement" FOR EACH ROW EXECUTE FUNCTION append_domain_event('stock','branchId','STOCK_CHANGED');
CREATE TRIGGER receipt_event AFTER INSERT ON "PurchaseReceipt" FOR EACH ROW EXECUTE FUNCTION append_domain_event('purchase','purchaseOrderId','PURCHASE_RECEIVED');
CREATE TRIGGER card_event AFTER INSERT ON "GiftCardTransaction" FOR EACH ROW EXECUTE FUNCTION append_domain_event('card','giftCardId','GIFT_CARD_CHANGED');
CREATE TRIGGER points_event AFTER INSERT ON "CustomerPointEntry" FOR EACH ROW EXECUTE FUNCTION append_domain_event('customer','customerId','POINTS_CHANGED');
CREATE TRIGGER shift_event AFTER UPDATE OF status ON "CashShift" FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status='CLOSED') EXECUTE FUNCTION append_domain_event('shift','id','SHIFT_CLOSED');

-- One head per aggregate per batch. An unresolved dead head blocks only
-- its own stream. Deduplication and the projection commit together.
CREATE FUNCTION dispatch_domain_events(batch_size INT) RETURNS INT LANGUAGE sql AS $$
 WITH heads AS MATERIALIZED (
 SELECT e.* FROM "DomainEvent" e
 WHERE NOT dead AND delivered IS NULL AND due<=statement_timestamp()
 AND NOT EXISTS(SELECT FROM "DomainEvent" p WHERE p.aggregate=e.aggregate AND p.id<e.id AND p.delivered IS NULL)
 ORDER BY due,id LIMIT greatest(1,least(batch_size,2000)) FOR UPDATE OF e SKIP LOCKED
 ), accepted AS (
 INSERT INTO "EventInbox"(consumer,event)
 SELECT 'activity-v1',id FROM heads WHERE version=1 ON CONFLICT DO NOTHING RETURNING event
 ), projected AS (
 INSERT INTO "EventTotal"(kind,total)
 SELECT h.kind,count(*) FROM heads h JOIN accepted a ON h.id=a.event GROUP BY h.kind ORDER BY h.kind
 ON CONFLICT(kind) DO UPDATE SET total="EventTotal".total+excluded.total
 ), finished AS (
 UPDATE "DomainEvent" e SET attempts=e.attempts+1,
 delivered=CASE WHEN h.version=1 THEN clock_timestamp() END,
 error=CASE WHEN h.version<>1 THEN 'Unsupported event version' END,
 dead=h.version<>1 AND e.attempts>=4,
 due=clock_timestamp()+interval '1 second' * power(2,least(e.attempts,6)) * (0.8+random()*0.4)
 FROM heads h WHERE h.id=e.id RETURNING e.id
 ) SELECT count(*)::int FROM finished
$$;
