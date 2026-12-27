# Can a manager refund another store’s order?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

Changing an order ID in a URL must still lead to an ownership decision. Controller metadata tells the guard which record to resolve.

```mermaid
flowchart TD
    A["Authenticated request"] --> B["Record scope"] --> C["Role check"]
```

## Follow the implementation

[sales-orders.controller.ts · L50–54](../../nestbackend/src/sales-orders/sales-orders.controller.ts#L50-L54)

```ts
@ApiTags('sales-orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('salesOrder')
@Controller('sales-orders')
```

StoreRecordGuard checks referenced records. An OWNER without a store assignment has an explicit bypass. Refunds separately require MANAGER or OWNER.

[store-record.guard.ts · L138–151](../../nestbackend/src/common/store-record.guard.ts#L138-L151)

```ts
    if (!records.length) return true;
    if (user.role === Role.OWNER && !user.storeId) return true;

    assertStoreAccess(user, null);
    await Promise.all(
      records.map(async ([recordKind, id]) => {
        const scope: RecordScope | null | undefined = await findScope[
          recordKind
        ](this.prisma, id);
        if (!scope) return;
        assertStoreAccess(user, scope.storeId);
        assertBranchAccess(user, scope.branchId);
      }),
    );
```

## Check the outcome

Compare the guard with the refund decorators below the controller declaration. Hiding the button alone cannot protect an order.

Related · [Why did a customer disappear on page two?](pagination.md)

---

Previous · [What happens when two tabs refresh?](sessions.md) · Next · [Can an importer read orders?](integration-keys.md)
