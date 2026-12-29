-- Existing orders have no verifiable historical promise.
ALTER TABLE "PurchaseOrder" ADD COLUMN "promisedDays" INTEGER;

CREATE FUNCTION snapshot_purchase_lead() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT "leadTimeDays" INTO NEW."promisedDays" FROM "Supplier" WHERE id = NEW."supplierId";
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchase_lead BEFORE INSERT ON "PurchaseOrder"
FOR EACH ROW EXECUTE FUNCTION snapshot_purchase_lead();
