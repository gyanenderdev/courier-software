/**
 * Day ranges in Indian time. Filters send dates as "YYYY-MM-DD", which parse to UTC midnight; the business day
 * is the IST day, so 00:00-05:30 IST bookings belong to that day, not the UTC day before.
 * A Date that is not a bare date (has a time) is used as it is.
 */
const IST = 330 * 60_000;
const isDateOnly = (d: Date) => d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;

/** Start of the IST day of a bare date. */
export const istStart = (d: Date): Date => (isDateOnly(d) ? new Date(d.getTime() - IST) : d);
export const istStartOpt = (d?: Date | null) => (d ? istStart(d) : undefined);
/** Last millisecond of the IST day of a bare date. */
export const istEnd = (d: Date): Date => new Date((isDateOnly(d) ? d.getTime() - IST : d.getTime()) + 86_399_999);
export const istEndOpt = (d?: Date | null) => (d ? istEnd(d) : undefined);
/** Today's IST date as a bare date (UTC midnight), for date-only fields such as invoice date. */
export const istToday = (): Date => new Date(new Date(Date.now() + IST).toISOString().slice(0, 10) + 'T00:00:00Z');

/** The Indian calendar day of a moment, as a date-only value (UTC midnight), to compare with date-only columns. */
export const istDay = (d: Date): Date => new Date(new Date(d.getTime() + IST).toISOString().slice(0, 10) + 'T00:00:00Z');
