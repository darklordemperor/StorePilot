# Can an importer read orders?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

An integration needs a store identity and a list of allowed operations. Verification can return null before granting either.

```mermaid
flowchart TD
    A["Presented key"] --> B["Key verification"] --> C["Scoped read"]
```

## Follow the implementation

[api-keys.service.ts · L163–176](../../nestbackend/src/api-keys/api-keys.service.ts#L163-L176)

```ts
      },
    });
    if (
      !found ||
      found.revokedAt ||
      (found.expiresAt && found.expiresAt.getTime() <= Date.now())
    ) {
      return null;
    }
    await this.prisma.apiKey.update({
      where: { id: found.id },
      data: { lastUsedAt: new Date() },
    });
    return { id: found.id, storeId: found.storeId, scopes: found.scopes };
```

The order list declares orders:read. Scope declarations are endpoint specific and cannot imply permission to refund.

[sales-orders.controller.ts · L68–74](../../nestbackend/src/sales-orders/sales-orders.controller.ts#L68-L74)

```ts
  @RequireApiKeyScopes('orders:read')
  @Get()
  findAll(
    @Query() query: SalesOrderQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrdersService.findAll({
```

## Check the outcome

Compare the list and create decorators. When a key stops working check revocation and expiry before rotating it.

Related · [How does a keyboard user find the active screen?](navigation.md)

---

Previous · [Can a manager refund another store’s order?](ownership.md) · Next · [Why did a customer disappear on page two?](pagination.md)
