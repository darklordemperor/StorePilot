# What can someone with a receipt link see?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A shopper can open a shared receipt without the dashboard. The lookup checks the link format and selects sale figures instead of loading an entire customer record.

```mermaid
flowchart TD
    A["Validate link"] --> B["Read selected fields"] --> C["Exclude drafts"]
```

## Follow the implementation

[sales-orders.service.ts · L700–715](../../nestbackend/src/sales-orders/sales-orders.service.ts#L700-L715)

```ts
  async findPublicReceipt(token: string) {
    const cleanToken = token.trim();
    if (!/^[A-Za-z0-9_-]{12,64}$/.test(cleanToken)) {
      throw new NotFoundException('Receipt not found');
    }
    const order = await this.prisma.salesOrder.findUnique({
      where: { receiptToken: cleanToken },
      select: {
        orderNumber: true,
        status: true,
        subtotal: true,
        discountAmount: true,
        taxAmount: true,
        taxInclusive: true,
        totalAmount: true,
        refundedAmount: true,
```

The response includes branch and item information. A draft or missing order produces the same not-found outcome.

[sales-orders.service.ts · L718–733](../../nestbackend/src/sales-orders/sales-orders.service.ts#L718-L733)

```ts
        store: { select: { name: true, currency: true, timezone: true } },
        branch: { select: { name: true, address: true } },
        items: {
          select: {
            quantity: true,
            unitPrice: true,
            lineTotal: true,
            product: { select: { name: true, sku: true } },
          },
        },
      },
    });
    if (!order || order.status === SalesOrderStatus.DRAFT) {
      throw new NotFoundException('Receipt not found');
    }
    return order;
```

## Check the outcome

Review the selected fields and status filter. Keep the link private because anyone holding it can request the exposed purchase details.

Related · [Why does a printed code differ from the label?](barcodes.md)

---

Previous · [What happens to split payments after a draft edit?](draft-payments.md) · Next · [Where does a product picture go?](media.md)
