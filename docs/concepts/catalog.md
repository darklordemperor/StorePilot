# Will a preview create duplicate products?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A manager previews an opening catalog before importing. The early return covers dry runs and rows with errors.

```mermaid
flowchart TD
    A["Import rows"] --> B["Check errors"] --> C["Preview or write"]
```

## Follow the implementation

[products.service.ts · L452–458](../../nestbackend/src/products/products.service.ts#L452-L458)

```ts
    if (dto.dryRun || errors.length > 0) {
      return {
        dryRun: Boolean(dto.dryRun),
        validCount,
        errorCount: errors.length,
        createdCount: 0,
        errors,
```

PostgreSQL also enforces per-store SKU and barcode uniqueness. A clean preview cannot reserve identifiers for a later write.

[schema.prisma · L376–378](../../nestbackend/prisma/schema.prisma#L376-L378)

```prisma
  @@unique([storeId, sku])
  @@unique([storeId, barcode])
  @@index([storeId])
```

## Check the outcome

Compare the early return with the transaction below it. If a second import wins, refresh the catalog before preparing a smaller batch.

Related · [When is a sale final?](checkout.md)

---

Previous · [Why might the browser block an API connection?](browser-policy.md) · Next · [Can two registers resume one basket?](held-carts.md)
