# Did a double click sell twice?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A register can lose the response after the database commits. An attempt key identifies the same submission while its input stays the same.

```mermaid
flowchart TD
    A["Register attempt"] --> B["Store and key lock"] --> C["Reuse or conflict"]
```

## Follow the implementation

[new-order-editor.tsx · L289–296](../../nextjsfrontend/app/dashboard/sales-orders/new-order-editor.tsx#L289-L296)

```tsx
        giftCardCode: form.giftCardCode.trim() || undefined,
        items: pricedLines.map(({ line, quantity, unitPrice }) => ({ productId: line.productId, quantity, unitPrice: Number(unitPrice) })),
      };
      // Sending the same sale again reuses its key, so a lost reply cannot record it twice.
      const sale = JSON.stringify(input);
      if (attempt.current?.sale !== sale) attempt.current = { sale, key: createClientReference() };
      await onCreate({ ...input, idempotencyKey: attempt.current.key });
      attempt.current = null;
```

A transaction lock serializes matching store and key pairs. The saved request hash distinguishes a retry from a changed basket.

[sales-orders.service.ts · L470–488](../../nestbackend/src/sales-orders/sales-orders.service.ts#L470-L488)

```ts
    // Held until commit, so a retry waits for the first request to finish.
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`sale:${storeId}:${idempotencyKey}`}, 0))
    `;
    const original = await tx.salesOrder.findUnique({
      where: { storeId_idempotencyKey: { storeId, idempotencyKey } },
      include: {
        items: { include: { product: true } },
        customer: true,
        branch: true,
        user: { select: PUBLIC_USER_SELECT },
      },
    });
    if (original && original.requestHash !== requestHash) {
      throw new ConflictException({
        code: 'SALE_REFERENCE_REUSED',
        message: 'This sale reference already belongs to a different sale.',
      });
    }
```

## Check the outcome

Follow the conflict branch. A fresh key bypasses this comparison, so check order history after a page reload.

Related · [What part of a split payment uses stored value?](gift-cards.md)

---

Previous · [When is a sale final?](checkout.md) · Next · [How much can points reduce the bill?](discounts.md)
