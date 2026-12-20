import { describe, expect, it } from 'vitest';
import { billingSettings, lastClosedPeriod } from './billing';

describe('billing periods', () => {
  it('monthly is the previous calendar month', () => {
    expect(lastClosedPeriod('MONTHLY', '2026-12-20')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(lastClosedPeriod('MONTHLY', '2027-01-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
  it('fortnightly is 1-15 or 16-end', () => {
    expect(lastClosedPeriod('FORTNIGHTLY', '2026-12-20')).toEqual({ from: '2026-12-01', to: '2026-12-15' });
    expect(lastClosedPeriod('FORTNIGHTLY', '2026-12-03')).toEqual({ from: '2026-11-16', to: '2026-11-30' });
    expect(lastClosedPeriod('FORTNIGHTLY', '2026-03-10')).toEqual({ from: '2026-02-16', to: '2026-02-28' });
  });
  it('weekly is last Monday to Sunday', () => {
    // 2026-12-20 is a Sunday: the last full week ended the Sunday before.
    expect(lastClosedPeriod('WEEKLY', '2026-12-20')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(lastClosedPeriod('WEEKLY', '2026-12-21')).toEqual({ from: '2026-12-14', to: '2026-12-20' });
  });
  it('none and bad settings fall back to defaults', () => {
    expect(lastClosedPeriod('NONE', '2026-12-20')).toBeNull();
    expect(billingSettings({ billing: { invoiceCycle: 'YEARLY' } })).toMatchObject({ invoiceCycle: 'NONE', limitAction: 'BLOCK' });
    expect(billingSettings({ billing: { invoiceCycle: 'MONTHLY', autoInvoice: true } })).toMatchObject({ invoiceCycle: 'MONTHLY', autoInvoice: true, agingLimitDays: 0 });
  });
});
