# Why did a customer disappear on page two?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

A cashier paging through names can skip a row if someone inserts a new name ahead of the current offset. The shared helper prioritizes a cursor over an offset and page number.

```mermaid
flowchart TD
    A["Directory filter"] --> B["Page boundary"] --> C["Rows"]
```

## Follow the implementation

[pagination-query.dto.ts · L54–57](../../nestbackend/src/common/dto/pagination-query.dto.ts#L54-L57)

```ts
  if (query?.cursor) return 1;
  if (query?.offset !== undefined) return query.offset;
  if (query?.page && query?.limit) return (query.page - 1) * query.limit;
  return undefined;
```

The directory builds its own offset with a default page size of 20. The shared cursor helper above applies to callers that explicitly use it. Neither approach freezes a changing directory.

[customer-directory.ts · L34–47](../../nestbackend/src/customers/customer-directory.ts#L34-L47)

```ts
) {
  const storeId = segment?.storeId ?? query.storeId;
  const search = query.search?.trim();
  const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
  const store = storeId
    ? Prisma.sql`AND c."storeId" = ${storeId}`
    : Prisma.empty;
  const matches = pattern
    ? Prisma.sql`AND (c."name" ILIKE ${pattern} OR c."email" ILIKE ${pattern} OR c."phone" ILIKE ${pattern})`
    : Prisma.empty;
  const minimumPurchases = segment?.minimumPurchases ?? 0;
  const minimumNetSpend = segment?.minimumNetSpend ?? 0;
  const limit = query.limit ?? 20;
  const offset = query.offset ?? ((query.page ?? 1) - 1) * limit;
```

## Check the outcome

Calculate page 3 at limit 10 with no cursor or offset. Expect 20 skipped rows. Restart paging after changing search filters.

Related · [Can an old response replace the next screen?](resource-state.md)

---

Previous · [Can an importer read orders?](integration-keys.md) · Next · [How does a keyboard user find the active screen?](navigation.md)
