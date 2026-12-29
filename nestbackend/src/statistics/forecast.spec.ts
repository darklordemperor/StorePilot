import {
  auditSales,
  observationWindow,
  forecastSales,
  demand,
  reorder,
  aging,
} from './forecast';

const until = '2026-03-10';
const day = (ago: number) =>
  new Date(Date.parse(until) - ago * 86400000).toISOString().slice(0, 10);
const rows = Array.from({ length: 28 }, (_, i) => ({
  day: day(i + 1),
  net: '10.55',
  invalid: 0,
}));

describe('forecast readiness', () => {
  it('uses complete store days across daylight saving', () => {
    const window = observationWindow(
      new Date('2026-03-10T03:59:59Z'),
      'America/New_York',
    );
    expect(window.until).toBe('2026-03-09');
    expect(window.end.toISOString()).toBe('2026-03-09T04:00:00.000Z');
    expect(window.from.toISOString()).toBe('2026-01-12T05:00:00.000Z');
  });
  it('rejects empty, stale and invalid evidence', () => {
    expect(auditSales([], until).issues).toContain('SHORT_HISTORY');
    expect(auditSales(rows.slice(15), until).issues).toEqual([
      'SPARSE_HISTORY',
      'STALE_HISTORY',
    ]);
    expect(
      auditSales([...rows, { day: null, invalid: 1, net: '0' }], until).issues,
    ).toEqual(['INVALID_ORDERS']);
    expect(auditSales(rows.slice(1), until)).toMatchObject({
      ready: true,
      zeroFilledDays: 1,
    });
  });
});

describe('weekday sales', () => {
  const window = observationWindow(new Date(until), 'UTC');
  it('keeps cents, projects the correct weekday and fills gaps', () => {
    expect(forecastSales(rows, window).sales).toEqual({
      days7: '73.85',
      days30: '316.50',
      days90: '949.50',
    });
    expect(forecastSales(rows.slice(1), window).sales?.days7).toBe('71.21');
    const weekly = rows.map((r) => ({
      ...r,
      net: new Date(r.day).getUTCDay() === 2 ? '1' : '0',
    }));
    expect(forecastSales(weekly, window).sales?.days30).toBe('5.00');
  });
  it('does not suggest zero for an unknown series', () => {
    expect(forecastSales([], window).sales).toBeNull();
  });
});

it('distinguishes sparse SKU history and invalid returns from zero sales', () => {
  const audit = auditSales(rows, until);
  const item = { stocked: day(40), units: 7, invalidUnits: 0 };
  expect(demand(item, until, audit)).toMatchObject({
    observedDays: 28,
    projected: { days7: 2, days30: 8, days90: 23 },
  });
  expect(demand({ ...item, units: 0 }, until, audit).projected?.days7).toBe(0);
  expect(
    demand({ ...item, stocked: day(13) }, until, audit).projected,
  ).toBeNull();
  expect(
    demand({ ...item, invalidUnits: 1 }, until, audit).projected,
  ).toBeNull();
});

it('credits open receipts and respects rule and demand thresholds', () => {
  const stock = { quantity: 3, incoming: 2, minimum: 5, target: 9 };
  const d = demand(
    { stocked: day(28), units: 56, invalidUnits: 0 },
    until,
    auditSales(rows, until),
  );
  expect(reorder(stock, d, 2)?.suggested).toBe(4);
  expect(reorder(stock, d, 7)?.suggested).toBe(9);
  expect(reorder({ ...stock, incoming: 14 }, d, 7)?.suggested).toBe(0);
  expect(reorder(stock, { ...d, projected: null }, 7)).toBeNull();
});

it('separates aged inventory from new, empty and recently sold inventory', () => {
  const item = { quantity: 3, cost: '1.235', stocked: day(90), lastSale: null };
  expect(aging(item, until, 90)).toMatchObject({
    status: 'DEAD',
    tiedCost: '3.71',
  });
  expect(aging({ ...item, quantity: 0 }, until, 90).status).toBe('EMPTY');
  expect(aging({ ...item, stocked: day(2) }, until, 90).status).toBe('NEW');
  expect(aging({ ...item, lastSale: day(2) }, until, 90).status).toBe('ACTIVE');
});
