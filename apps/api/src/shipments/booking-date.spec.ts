import { describe, expect, it } from 'vitest';
import { bookingDateInput } from './shipments.schemas';

describe('booking date from the form', () => {
  it('keeps the IST day and uses the current IST time of day', () => {
    const now = new Date('2026-12-21T05:30:00Z'); // 11:00 IST
    expect((bookingDateInput('2026-12-21', now) as Date).toISOString()).toBe('2026-12-21T05:30:00.000Z');
    expect((bookingDateInput('2026-12-18', now) as Date).toISOString()).toBe('2026-12-18T05:30:00.000Z');
    // just after midnight IST the day is still the one typed
    const late = new Date('2026-12-20T19:00:00Z'); // 00:30 IST on the 21st
    expect((bookingDateInput('2026-12-21', late) as Date).toISOString()).toBe('2026-12-20T19:00:00.000Z');
  });
  it('leaves full timestamps alone', () => {
    expect(bookingDateInput('2026-12-21T10:00:00Z')).toBe('2026-12-21T10:00:00Z');
    expect(bookingDateInput(undefined)).toBeUndefined();
  });
});
