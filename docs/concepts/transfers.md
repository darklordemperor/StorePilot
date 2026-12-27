# Does approval move stock?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A branch wants stock from another site. The route check rules out a transfer back to the same branch.

```mermaid
flowchart TD
    A["Validate route"] --> B["Claim transition"] --> C["Receive stock"]
```

## Follow the implementation

[stock-transfers.service.ts · L232–245](../../nestbackend/src/stock-transfers/stock-transfers.service.ts#L232-L245)

```ts
  ) {
    if (input.sourceBranchId === input.destinationBranchId)
      throw new BadRequestException('Choose two different branches');
    const branches = await tx.$queryRaw<Array<{ storeId: string }>>`
      SELECT "storeId" FROM "Branch"
      WHERE "id" IN (${input.sourceBranchId}, ${input.destinationBranchId})
        AND "archivedAt" IS NULL
      ORDER BY "id" FOR SHARE
    `;
    if (branches.length !== 2 || branches[0].storeId !== branches[1].storeId) {
      throw new BadRequestException(
        'Choose two active branches from the same store',
      );
    }
```

A conditional status update claims the transition. Approval checks availability and receipt invokes transferStock. A repeated transition has its own decision path.

[stock-transfers.service.ts · L159–187](../../nestbackend/src/stock-transfers/stock-transfers.service.ts#L159-L187)

```ts
      }[target];
      const changed = await tx.stockTransfer.updateMany({
        where: { id, status: { in: previousStatuses[target] } },
        data: { status: target, ...metadata },
      });
      const transfer = await tx.stockTransfer.findUniqueOrThrow({
        where: { id },
        include: transferDisplay,
      });
      if (!changed.count) {
        if (
          transfer.status === target ||
          (target === 'APPROVED' && transfer.status === 'RECEIVED')
        ) {
          return presentTransfer(transfer);
        }
        const messages = {
          APPROVED: 'Only a requested transfer can be approved',
          RECEIVED: 'Only an approved transfer can be received',
          CANCELLED: 'Only a requested or approved transfer can be cancelled',
        };
        throw new ConflictException(messages[target]);
      }

      if (target !== 'CANCELLED') {
        await this.requireEligibleRoute(tx, transfer);
        if (target === 'APPROVED') await this.requireSourceStock(tx, transfer);
        else await this.inventory.transferStock(tx, transfer, actorId);
      }
```

## Check the outcome

Read the zero-update branch before assuming a second receipt moved stock again. Check both branch balances and the transfer reference.

Related · [When should the store hear about low stock?](reorder.md)

---

Previous · [What if someone sells during a count?](counts.md) · Next · [What if a delivery arrives in two vans?](receiving.md)
