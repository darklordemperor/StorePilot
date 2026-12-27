# Why does a printed code differ from the label?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A shelf label may contain symbols outside the Code 39 alphabet. The encoder cleans input before translating characters into alternating bars and spaces.

```mermaid
flowchart TD
    A["Normalize text"] --> B["Encode bars"] --> C["Print quiet zone"]
```

## Follow the implementation

[barcode.ts · L50–60](../../nextjsfrontend/lib/barcode.ts#L50-L60)

```ts
export function encodeCode39(rawValue: string): { rects: BarcodeRect[]; width: number; text: string } {
  const cleaned = rawValue
    .trim()
    .toUpperCase()
    .replaceAll(/[^0-9A-Z\-.\s$/+%]/g, "");
  if (!cleaned) return { rects: [], width: 0, text: "" };

  const encoded = `*${cleaned}*`;
  const narrow = 2;
  const wide = 5;
  const gap = 2;
```

The utility test exercises supported and unsupported input. A readable label can still encode different text after cleaning.

[frontend-utilities.test.mjs · L144–151](../../nextjsfrontend/test/frontend-utilities.test.mjs#L144-L151)

```mjs
test("encodeCode39 builds scannable Code 39 bars and strips unsupported characters", () => {
  const result = encodeCode39(" so-1001# ");
  assert.equal(result.text, "SO-1001");
  // * + 7 chars + * = 9 symbols * 5 bars per symbol = 45 bars
  assert.equal(result.rects.length, 45);
  assert.ok(result.width > 100);
  assert.deepEqual(encodeCode39("   "), { rects: [], width: 0, text: "" });
});
```

## Check the outcome

Run npm.cmd run test:frontend from the root. Expect the Code 39 case to pass. Compare scanner output with the normalized text before relying on a physical printer.

Related · [Can a discontinued product come back?](archive.md)

---

Previous · [Where does a product picture go?](media.md) · Next · [What if the same SKU appears twice?](repeated-lines.md)
