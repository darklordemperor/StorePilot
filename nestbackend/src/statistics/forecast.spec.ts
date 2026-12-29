import { auditSales, observationWindow } from './forecast';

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
