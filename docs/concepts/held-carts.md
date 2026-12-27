# Can two registers resume one basket?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A shopper leaves to fetch another item. The register saves a form under an active branch with a limit of 30 carts per branch.

```mermaid
flowchart TD
    A["Save branch cart"] --> B["Delete and return"] --> C["Notify registers"]
```

## Follow the implementation

[held-carts.service.ts · L45–56](../../nestbackend/src/held-carts/held-carts.service.ts#L45-L56)

```ts
    const cart = await this.prisma.$transaction(async (tx) => {
      // The lock keeps two registers from both taking the last place.
      const [branch] = await tx.$queryRaw<Array<{ storeId: string }>>`
        SELECT "storeId" FROM "Branch"
        WHERE "id" = ${branchId} AND "archivedAt" IS NULL FOR NO KEY UPDATE
      `;
      if (!branch) throw new BadRequestException('Choose an active branch');
      const held = await tx.heldCart.count({ where: { branchId } });
      if (held >= HELD_CART_LIMIT) {
        throw new BadRequestException(
          `This branch already holds ${HELD_CART_LIMIT} carts. Resume or delete one first`,
        );
```

Taking the cart consumes its row. Another register can see an already-taken error. This is separate from committing a sale.

[held-carts.service.ts · L74–85](../../nestbackend/src/held-carts/held-carts.service.ts#L74-L85)

```ts
  async take(id: string) {
    const cart = await this.prisma.heldCart.findUnique({
      where: { id },
      select: heldCartSelect,
    });
    // `delete` would return the cart to both of two requests at the same time.
    const { count } = await this.prisma.heldCart.deleteMany({ where: { id } });
    if (!cart || !count) {
      throw new NotFoundException('This held cart was already taken');
    }
    this.changed(cart);
    return cart;
```

## Check the outcome

Follow the DELETE path and changed callback. If the response disappears, refresh the list and check the other register before rebuilding the basket.

Related · [Did a double click sell twice?](retries.md)

---

Previous · [Will a preview create duplicate products?](catalog.md) · Next · [When is a sale final?](checkout.md)
