# How does a checkout reach Nest?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

A cashier sends JSON to /api/sales-orders. Nest applies a shared prefix and filters incoming fields before the controller calls its service.

```mermaid
flowchart TD
    A["Browser request"] --> B["Global validation"] --> C["Sales module"]
```

## Follow the implementation

[main.ts · L52–59](../../nestbackend/src/main.ts#L52-L59)

```ts
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      validatorPackage: classValidator,
      transformerPackage: classTransformer,
    }),
```

The module supplies inventory, statistics and webhooks through dependency injection. These are collaborators inside one API process.

[sales-orders.module.ts · L9–13](../../nestbackend/src/sales-orders/sales-orders.module.ts#L9-L13)

```ts
@Module({
  imports: [InventoryModule, StatisticsModule, WebhooksModule],
  controllers: [SalesOrdersController, PublicReceiptsController],
  providers: [SalesOrdersService],
  exports: [SalesOrdersService],
```

## Check the outcome

Inspect the pipe options before debugging missing fields. A rejected DTO never reaches stock deduction.

Related · [Why can a correct password still fail?](login.md)

---

Previous · [Guide index](../concepts.md) · Next · [Why does a register start in Thai?](preferences.md)
