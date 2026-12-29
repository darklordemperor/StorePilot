import { auditSales, observationWindow, forecastSales } from './forecast';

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
