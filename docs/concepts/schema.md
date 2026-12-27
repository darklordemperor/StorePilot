# What survives when a cart creator leaves?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A cashier leaves while a basket waits. Deleting the user clears the creator reference. Deleting a parent branch or store cascades to its held carts.

```mermaid
flowchart TD
    A["Migration creates table"] --> B["Foreign keys"] --> C["Prisma model"]
```

## Follow the implementation

[migration.sql · L13–22](../../nestbackend/prisma/migrations/20261224150200_held_carts/migration.sql#L13-L22)

```sql
CREATE INDEX "HeldCart_storeId_createdAt_idx" ON "HeldCart"("storeId", "createdAt");
CREATE INDEX "HeldCart_branchId_createdAt_idx" ON "HeldCart"("branchId", "createdAt");
CREATE INDEX "HeldCart_createdById_idx" ON "HeldCart"("createdById");

ALTER TABLE "HeldCart" ADD CONSTRAINT "HeldCart_storeId_fkey"
  FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HeldCart" ADD CONSTRAINT "HeldCart_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HeldCart" ADD CONSTRAINT "HeldCart_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

The model stores the form as JSON and indexes store and branch by creation time. Foreign keys protect the parent links while the form still needs application validation.

[schema.prisma · L773–788](../../nestbackend/prisma/schema.prisma#L773-L788)

```prisma
model HeldCart {
  id          String   @id @default(uuid())
  storeId     String
  branchId    String
  createdById String?
  label       String
  /// The order form as it was. Prices and stock are read again on resume.
  form        Json
  createdAt   DateTime @default(now()) @db.Timestamptz(3)
  store       Store    @relation(fields: [storeId], references: [id], onDelete: Cascade)
  branch      Branch   @relation(fields: [branchId], references: [id], onDelete: Cascade)
  createdBy   User?    @relation(fields: [createdById], references: [id], onDelete: SetNull)

  @@index([storeId, createdAt])
  @@index([branchId, createdAt])
  @@index([createdById])
```

## Check the outcome

Compare the SQL delete actions with the optional creator field. A generated client alone cannot create the table. Confirm migration status before enabling this feature.

Related · [Will a deadlock repeat the checkout callback?](conflicts.md)

---

Previous · [Who changed this order?](activity.md) · Next · [How many database connections can a replica use?](connections.md)
