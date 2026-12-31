export const DEFAULT_TIMEZONE = 'Asia/Bangkok';

function parseYmd(dateStr: string): [number, number, number] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return [year, month, day];
}

function timezoneOffsetMs(utcDate: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(utcDate).map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - utcDate.getTime();
}

export function isValidTimeZone(timeZone: string | null | undefined): boolean {
  if (!timeZone) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/** Midnight UTC of the calendar day that `date` falls on in `timeZone`. */
export function zonedCalendarDay(
  date: Date,
  timeZone = DEFAULT_TIMEZONE,
): Date {
  const local = new Date(date.getTime() + timezoneOffsetMs(date, timeZone));
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()),
  );
}

/**
 * Returns the UTC Date corresponding to 00:00:00 of `dateStr` (YYYY-MM-DD) in `timeZone`.
 * Returns an Invalid Date when `dateStr` is not a valid calendar date.
 */
export function zonedDayStart(
  dateStr: string,
  timeZone = DEFAULT_TIMEZONE,
): Date {
  const parsed = parseYmd(dateStr);
  if (!parsed) return new Date(Number.NaN);
  const tz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const [year, month, day] = parsed;
  const targetUtcWall = Date.UTC(year, month - 1, day, 0, 0, 0);
  // Two-pass refinement handles DST transitions cleanly.
  const firstGuess = new Date(
    targetUtcWall - timezoneOffsetMs(new Date(targetUtcWall), tz),
  );
  const refinedOffset = timezoneOffsetMs(firstGuess, tz);
  return new Date(targetUtcWall - refinedOffset);
}

/**
 * Returns the UTC Date corresponding to 00:00:00 of the calendar day after `dateStr` in `timeZone`.
 */
export function zonedNextDayStart(
  dateStr: string,
  timeZone = DEFAULT_TIMEZONE,
): Date {
  const parsed = parseYmd(dateStr);
  if (!parsed) return new Date(Number.NaN);
  const next = new Date(Date.UTC(parsed[0], parsed[1] - 1, parsed[2] + 1));
  const nextYmd = next.toISOString().slice(0, 10);
  return zonedDayStart(nextYmd, timeZone);
}

export async function resolveStoreTimezone(
  prisma: {
    store?: {
      findUnique?: (args: {
        where: { id: string };
        select: { timezone: true };
      }) => Promise<{ timezone?: string | null } | null>;
    };
  },
  storeId?: string | null,
): Promise<string> {
  if (!storeId || !prisma.store?.findUnique) {
    return DEFAULT_TIMEZONE;
  }
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: { timezone: true },
  });
  return isValidTimeZone(store?.timezone)
    ? (store?.timezone as string)
    : DEFAULT_TIMEZONE;
}

/** Local inclusive calendar dates mapped to a half-open UTC interval. */
export function businessRange(first: string, last: string, zone: string) {
  const start = zonedDayStart(first, zone);
  const finalDay = zonedDayStart(last, zone);
  if (!(start <= finalDay)) return null;
  return { start, end: zonedNextDayStart(last, zone) };
}
