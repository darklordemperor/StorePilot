# Why did the drawer close short?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

The cashier counts physical cash. Card receipts stay outside that count. A counted 480 against an expected 500 produces a variance of minus 20.

```mermaid
flowchart TD
    A["Tender totals"] --> B["Compare count"] --> C["Review discrepancy"]
```

## Follow the implementation

[cash-shifts.service.ts · L171–176](../../nestbackend/src/cash-shifts/cash-shifts.service.ts#L171-L176)

```ts
        const expectedCash = new Decimal(shift.openingFloat)
          .add(byMethod.CASH)
          .add(netDrawerMovements)
          .toDecimalPlaces(2);
        const countedCash = new Decimal(dto.countedCash).toDecimalPlaces(2);
        const variance = countedCash.sub(expectedCash).toDecimalPlaces(2);
```

Review requires a closed shift with a discrepancy. Recording a review acknowledges the investigation and preserves the original difference.

[cash-shifts.service.ts · L237–244](../../nestbackend/src/cash-shifts/cash-shifts.service.ts#L237-L244)

```ts
      if (target.status !== CashShiftStatus.CLOSED) {
        throw new BadRequestException('Close the cash shift before the review');
      }
      if (!target.variance || new Decimal(target.variance).isZero()) {
        throw new BadRequestException('The cash of this shift matched');
      }

      const reviewNote = dto.note?.trim() || null;
```

## Check the outcome

Check cash movements, drops and refund timing against the Z-report. A matching drawer should fail the review precondition.

Related · [Why is profit below sales less cost?](profit.md)

---

Previous · [When should the store hear about low stock?](reorder.md) · Next · [Which month gets a late refund?](tax.md)
