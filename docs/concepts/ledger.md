# Why keep movements beside stock balances?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

The shelf view needs one current quantity per product and branch. An investigator also needs the history behind it.

```mermaid
flowchart TD
    A["Branch balance"] --> B["Movement evidence"] --> C["Reference checks"]
```

## Follow the implementation

[schema.prisma · L397–408](../../nestbackend/prisma/schema.prisma#L397-L408)

```prisma
model InventoryStock {
  id        String   @id @default(uuid())
  quantity  Int      @default(0)
  productId String
  branchId  String
  product   Product  @relation(fields: [productId], references: [id], onDelete: Restrict)
  branch    Branch   @relation(fields: [branchId], references: [id], onDelete: Restrict)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([productId, branchId])
  @@index([branchId])
```

Movement uniqueness covers specific references such as receipt and product. An adjustment stores an absolute count, so blindly adding every movement gives a misleading total.

[schema.prisma · L452–458](../../nestbackend/prisma/schema.prisma#L452-L458)

```prisma
  @@unique([stockTransferId, productId, type])
  @@unique([purchaseReceiptId, productId])
  @@unique([stockCountId, productId])
  @@index([branchId, productId])
  @@index([productId])
  @@index([branchId])
  @@index([userId])
```

## Check the outcome

Compare keys on both models with the migrations. A nullable reference cannot provide a universal duplicate guard. Reconcile in movement order.

Related · [Does approval move stock?](transfers.md)

---

Previous · [What if two tills sell the last box?](balances.md) · Next · [What if someone sells during a count?](counts.md)
