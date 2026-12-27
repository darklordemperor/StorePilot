# Can two stores share a reporting currency?

[README](../../README.md) · [Walkthrough](../concepts.md) · Stock and reporting

A store reports in another currency. The lookup can use a direct quote or invert the reverse quote. Missing data returns 1 with a warning flag.

```mermaid
flowchart TD
    A["Same currency"] --> B["Direct or inverse quote"] --> C["Flag missing rate"]
```

## Follow the implementation

[fx-rates.service.ts · L12–23](../../nestbackend/src/fx-rates/fx-rates.service.ts#L12-L23)

```ts
  if (from === to) return { rate: 1, missing: false };
  const direct = rates.find(
    (r) => r.baseCurrency === from && r.quoteCurrency === to,
  );
  if (direct) return { rate: Number(direct.rate), missing: false };
  const inverse = rates.find(
    (r) => r.baseCurrency === to && r.quoteCurrency === from,
  );
  if (inverse && Number(inverse.rate) > 0) {
    return { rate: 1 / Number(inverse.rate), missing: false };
  }
  return { rate: 1, missing: true };
```

The rate writer validates input before updating the pair. A fallback of one can distort comparisons if the missing flag is ignored.

[fx-rates.service.ts · L37–47](../../nestbackend/src/fx-rates/fx-rates.service.ts#L37-L47)

```ts
    const baseCurrency = dto.baseCurrency.trim().toUpperCase();
    const quoteCurrency = dto.quoteCurrency.trim().toUpperCase();
    if (baseCurrency === quoteCurrency) {
      throw new BadRequestException(
        'Base and quote currencies must be different',
      );
    }
    return this.prisma.currencyRate.upsert({
      where: {
        baseCurrency_quoteCurrency: { baseCurrency, quoteCurrency },
      },
```

## Check the outcome

Follow a pair with neither quote. Expect missing true. Verify the pair direction before trusting consolidated totals.

Related · [What goes into a downloaded sales file?](exports.md)

---

Previous · [Why is profit below sales less cost?](profit.md) · Next · [Why does midnight change the report?](dates.md)
