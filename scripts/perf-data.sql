BEGIN;
CREATE FUNCTION pg_temp.key(i int) RETURNS text LANGUAGE SQL IMMUTABLE AS
$$ SELECT '00000000-0000-4000-8000-' || lpad(i::text,12,'0') $$;
INSERT INTO "Store"(id,name,"updatedAt") SELECT pg_temp.key(n),'Shop '||n,now() FROM generate_series(1,5)n;
INSERT INTO "User"(id,email,"passwordHash",role,"storeId","updatedAt")
VALUES(gen_random_uuid(),'owner@storepilot.local',:'hash','OWNER',pg_temp.key(1),now());
INSERT INTO "Branch"(id,name,"storeId","updatedAt")
SELECT pg_temp.key(n),'Branch '||n,pg_temp.key(1+(n-1)/10),now() FROM generate_series(1,50)n;
INSERT INTO "Product"(id,name,sku,"storeId",price,"updatedAt")
SELECT pg_temp.key(n),'Coffee '||n,'SKU'||n,pg_temp.key(1+(n-1)/2000),50,now() FROM generate_series(1,10000)n;
INSERT INTO "Customer"(id,name,"storeId","updatedAt")
SELECT gen_random_uuid(),'Customer '||n,pg_temp.key(1+(n-1)/4000),now() FROM generate_series(1,20000)n;
INSERT INTO "InventoryStock"(id,"productId","branchId",quantity,"updatedAt")
SELECT gen_random_uuid(),p.id,b.id,500,now() FROM "Product" p JOIN "Branch" b USING ("storeId");
COMMIT;
-- Domain events acquire transaction-scoped locks. Keep all five receipts per
-- balance but release fixture locks between groups before starting any VUs.
CREATE TEMP TABLE opening AS
SELECT (row_number() OVER (ORDER BY "branchId","productId")-1)/1000 AS batch,
       "productId","branchId" FROM "InventoryStock";
CREATE INDEX ON opening(batch);
ANALYZE opening;
SELECT format($sql$
INSERT INTO "StockMovement"(id,type,"productId","branchId",quantity)
SELECT gen_random_uuid(),'IN',"productId","branchId",100
FROM opening CROSS JOIN generate_series(1,5) WHERE batch=%s
$sql$, batch) FROM (SELECT DISTINCT batch FROM opening) groups ORDER BY batch
\gexec
SELECT format($sql$
INSERT INTO "SalesOrder"(id,"orderNumber","storeId","branchId","createdAt","updatedAt")
SELECT gen_random_uuid(),'PERF-'||n,pg_temp.key(1+(n-1)/20000),pg_temp.key(1+(n-1)/2000),%L::timestamptz-n*interval '1 minute',%L::timestamptz
FROM generate_series(%s,%s)n
$sql$,now(),now(),start_id,start_id+999) FROM generate_series(1,100000,1000) start_id
\gexec
-- Settle seed-only events before starting the workload. Each dispatch commits
-- separately so that the next event in a product stream becomes eligible.
ANALYZE "DomainEvent";
SELECT 'SELECT dispatch_domain_events(2000)' FROM generate_series(1,310)
\gexec
DO $$
BEGIN
  IF EXISTS (SELECT FROM "DomainEvent" WHERE delivered IS NULL)
     OR (SELECT count(*) FROM "StockMovement") <> 500000
     OR (SELECT count(*) FROM "SalesOrder") <> 100000 THEN
    RAISE EXCEPTION 'Incomplete performance fixture';
  END IF;
END $$;
ANALYZE;
EXPLAIN (ANALYZE,BUFFERS) SELECT id FROM "Product" WHERE "storeId"=pg_temp.key(1) ORDER BY "createdAt" DESC,id DESC OFFSET 1950 LIMIT 50;
EXPLAIN (ANALYZE,BUFFERS) SELECT "productId",sum(quantity) FROM "InventoryStock" WHERE "productId" IN (SELECT pg_temp.key(n) FROM generate_series(1,50)n) GROUP BY "productId";
