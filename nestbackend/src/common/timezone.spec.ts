import {
  DEFAULT_TIMEZONE,
  isValidTimeZone,
  resolveStoreTimezone,
  zonedCalendarDay,
  zonedDayStart,
  zonedNextDayStart,
} from './timezone';

describe('timezone helpers', () => {
  it('computes exact UTC bounds for Asia/Bangkok (+07:00) and America/New_York (DST)', () => {
    expect(zonedDayStart('2026-06-15', 'Asia/Bangkok').toISOString()).toBe(
      '2026-06-14T17:00:00.000Z',
    );
    expect(zonedNextDayStart('2026-06-15', 'Asia/Bangkok').toISOString()).toBe(
      '2026-06-15T17:00:00.000Z',
    );
    // EDT (-04:00) in June
    expect(zonedDayStart('2026-06-15', 'America/New_York').toISOString()).toBe(
      '2026-06-15T04:00:00.000Z',
    );
    // EST (-05:00) in January
    expect(zonedDayStart('2026-01-15', 'America/New_York').toISOString()).toBe(
      '2026-01-15T05:00:00.000Z',
    );
    expect(Number.isNaN(zonedDayStart('2026-02-30').getTime())).toBe(true);
    expect(Number.isNaN(zonedNextDayStart('bad-date').getTime())).toBe(true);
  });

  it('finds the calendar day of a moment in a time zone', () => {
    const lateEvening = new Date('2026-06-15T18:30:00Z');
    expect(zonedCalendarDay(lateEvening, 'Asia/Bangkok')).toEqual(
      new Date('2026-06-16T00:00:00Z'),
    );
    expect(zonedCalendarDay(lateEvening, 'America/New_York')).toEqual(
      new Date('2026-06-15T00:00:00Z'),
    );
  });

  it('validates IANA timezones and resolves Store.timezone with fallback', async () => {
    expect(isValidTimeZone('Asia/Tokyo')).toBe(true);
    expect(isValidTimeZone('Not/A_Zone')).toBe(false);
    expect(isValidTimeZone(null)).toBe(false);

    expect(await resolveStoreTimezone({}, undefined)).toBe(DEFAULT_TIMEZONE);
    expect(
      await resolveStoreTimezone(
        {
          store: {
            findUnique: jest.fn().mockResolvedValue({ timezone: 'Asia/Tokyo' }),
          },
        },
        'store-1',
      ),
    ).toBe('Asia/Tokyo');
    expect(
      await resolveStoreTimezone(
        {
          store: {
            findUnique: jest.fn().mockResolvedValue({ timezone: 'Invalid/TZ' }),
          },
        },
        'store-1',
      ),
    ).toBe(DEFAULT_TIMEZONE);
  });
});
