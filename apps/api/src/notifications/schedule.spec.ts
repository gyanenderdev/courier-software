import { describe, expect, it } from 'vitest';
import { dueAt, previousIstDay } from './schedule';

// 2026-12-21 is a Monday. 10:00 IST = 04:30 UTC.
const t = (iso: string) => new Date(iso);

describe('dueAt', () => {
  it('weekly Monday 10:00 IST by default', () => {
    expect(dueAt(null, t('2026-12-21T04:00:00Z'), t('2026-12-21T05:00:00Z'))?.toISOString()).toBe('2026-12-21T04:30:00.000Z');
    expect(dueAt(null, t('2026-12-22T04:00:00Z'), t('2026-12-22T05:00:00Z'))).toBeNull();
  });
  it('daily at a chosen time', () => {
    expect(dueAt({ cycle: 'DAILY', time1: '08:00' }, t('2026-12-22T02:00:00Z'), t('2026-12-22T03:00:00Z'))?.toISOString()).toBe('2026-12-22T02:30:00.000Z');
  });
  it('twice a day', () => {
    const s = { cycle: 'TWICE_A_DAY', time1: '11:00', time2: '17:00' };
    expect(dueAt(s, t('2026-12-22T05:00:00Z'), t('2026-12-22T06:00:00Z'))?.toISOString()).toBe('2026-12-22T05:30:00.000Z');
    expect(dueAt(s, t('2026-12-22T11:00:00Z'), t('2026-12-22T12:00:00Z'))?.toISOString()).toBe('2026-12-22T11:30:00.000Z');
  });
  it('monthly on the 1st, never when manual', () => {
    expect(dueAt({ cycle: 'MONTHLY' }, t('2027-01-01T04:00:00Z'), t('2027-01-01T05:00:00Z'))?.toISOString()).toBe('2027-01-01T04:30:00.000Z');
    expect(dueAt({ cycle: 'MANUALLY' }, t('2026-12-21T04:00:00Z'), t('2026-12-21T05:00:00Z'))).toBeNull();
  });
  it('previous IST day', () => {
    const p = previousIstDay(t('2026-12-22T04:30:00Z'));
    expect(p.label).toBe('2026-12-21');
    expect(p.from.toISOString()).toBe('2026-12-20T18:30:00.000Z');
  });
});
