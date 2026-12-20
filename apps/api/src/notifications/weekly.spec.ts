import { describe, expect, it } from 'vitest';
import { weeklyMoment } from './notifications.module';

describe('weeklyMoment', () => {
  it('finds Monday 10:00 IST inside the window', () => {
    // 2026-12-21 is a Monday; 10:00 IST = 04:30 UTC
    expect(weeklyMoment(new Date('2026-12-21T04:29:50Z'), new Date('2026-12-21T04:30:05Z'))?.toISOString()).toBe('2026-12-21T04:30:00.000Z');
    expect(weeklyMoment(new Date('2026-12-21T04:30:00Z'), new Date('2026-12-21T04:30:15Z'))).toBeNull();
    expect(weeklyMoment(new Date('2026-12-22T04:29:50Z'), new Date('2026-12-22T04:30:05Z'))).toBeNull();
    // a long gap still fires once, for the latest Monday
    expect(weeklyMoment(new Date('2026-12-10T00:00:00Z'), new Date('2026-12-23T00:00:00Z'))?.toISOString()).toBe('2026-12-21T04:30:00.000Z');
  });
});
