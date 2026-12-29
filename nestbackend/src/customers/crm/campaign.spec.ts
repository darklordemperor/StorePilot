import { preview, allocate } from './campaign';
const q = {
  name: 'Tea',
  storeId: 's',
  startsAt: '2030-01-01T00:00Z',
  endsAt: '2030-02-01T00:00Z',
  segment: 'ALL' as const,
  discount: 1.2,
  cost: 0.1,
  budget: 2.49,
};
it('prices fixed offers in cents and binds the preview to terms and consent', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const result = preview(q, ids, 0);
  expect(result).toMatchObject({ treated: 1, control: 1, reserved: '1.30' });
  expect(preview({ ...q, budget: 2.5 }, ids, 0).treated).toBe(2);
  expect(preview(q, ids.slice(1), 0).quote).not.toBe(result.quote);
  expect(() => preview(q, ids, Date.parse(q.endsAt))).toThrow();
  expect(() => preview({ ...q, cost: 3 }, ids, 0)).toThrow();
});
it('allocates two disjoint arms without replacement', () => {
  const rows = allocate(['a', 'b', 'c', 'd', 'e'], 2);
  expect(new Set(rows.map((r) => r.customerId)).size).toBe(4);
  expect(rows.filter((r) => r.promoId)).toHaveLength(2);
});
