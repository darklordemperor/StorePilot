# How do we check competing registers?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

Two registers may read a cart before either deletes it. The service checks the number of rows removed before returning the saved form.

```mermaid
flowchart TD
    A["Create one cart"] --> B["Run two takes"] --> C["Assert one winner"]
```

## Follow the implementation

[held-carts.service.ts · L75–84](../../nestbackend/src/held-carts/held-carts.service.ts#L75-L84)

```ts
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
```

The database test starts two takes and expects one success and one failure. It also verifies the winner received the form and the list is empty.

[store-operations.e2e-spec.ts · L222–240](../../nestbackend/test/store-operations.e2e-spec.ts#L222-L240)

```ts
    it('lets only one register resume a cart', async () => {
      const { storeId, branchId, productId } = await openStore();
      const carts = app.get(HeldCartsService);
      const { id } = await carts.create(cart(branchId, productId), userId);
      expect(await carts.findAll({ storeId })).toHaveLength(1);
      const replies = await Promise.allSettled([
        carts.take(id),
        carts.take(id),
      ]);
      expect(replies.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const taken = replies.find((reply) => reply.status === 'fulfilled');
      expect(taken?.value.form).toMatchObject({
        lines: [{ productId, quantity: '2' }],
      });
      expect(await carts.findAll({ storeId })).toEqual([]);
    });
```

## Check the outcome

Read the Promise.allSettled assertions. Run the PostgreSQL suite only with disposable test settings from CI. This test calls the service directly and does not simulate a lost HTTP response.

Related · [How does a checkout reach Nest?](startup.md)

---

Previous · [How recent is a recoverable copy?](backups.md) · Next · [What does a green build establish?](quality.md)
