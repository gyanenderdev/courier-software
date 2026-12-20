import { describe, expect, it } from 'vitest';
import { checkKyc, parseEmailList, pickupSlot } from './validation';

describe('checkKyc', () => {
  it('accepts valid numbers and normalises them', () => {
    expect(checkKyc('GSTIN', '07abcde1234f1z5')).toEqual({ ok: true, value: '07ABCDE1234F1Z5' });
    expect(checkKyc('AADHAAR', '1234 5678 9012')).toEqual({ ok: true, value: '123456789012' });
    expect(checkKyc('PAN', 'abcde1234f').ok).toBe(true);
    expect(checkKyc('PASSPORT', 'K1234567').ok).toBe(true);
    expect(checkKyc('VOTER_ID', 'ABC1234567').ok).toBe(true);
    expect(checkKyc('EORI', 'GB123456789000').ok).toBe(true);
    expect(checkKyc('OTHER', 'anything 1').ok).toBe(true);
  });
  it('rejects wrong formats with a reason', () => {
    expect(checkKyc('GSTIN', '07ABCDE1234F1X5')).toMatchObject({ ok: false });
    expect(checkKyc('AADHAAR', '12345')).toMatchObject({ ok: false, error: expect.stringMatching(/12 digits/) });
    expect(checkKyc('PAN', 'ABCD1234F').ok).toBe(false);
    expect(checkKyc('EORI', 'GB12345678901234567').ok).toBe(false);
    expect(checkKyc('XYZ', '1').ok).toBe(false);
  });
});

describe('parseEmailList', () => {
  it('splits and dedupes', () => expect(parseEmailList('A@x.com; b@y.in, a@x.com')).toEqual({ ok: true, emails: ['a@x.com', 'b@y.in'] }));
  it('finds the bad one', () => expect(parseEmailList('a@x.com, nope')).toEqual({ ok: false, error: 'Not an email address: nope' }));
});

describe('pickupSlot (India time)', () => {
  const ist = (s: string) => new Date(s + '+05:30');
  it('keeps a time inside 9 AM - 7 PM', () => expect(pickupSlot(ist('2026-12-21T11:30:00'))).toEqual({ at: ist('2026-12-21T11:30:00'), moved: false }));
  it('early morning moves to 9 AM', () => expect(pickupSlot(ist('2026-12-21T07:00:00')).at).toEqual(ist('2026-12-21T09:00:00')));
  it('after 7 PM moves to next day 9 AM', () => expect(pickupSlot(ist('2026-12-21T19:30:00')).at).toEqual(ist('2026-12-22T09:00:00')));
  it('Saturday night and Sunday move to Monday', () => {
    expect(pickupSlot(ist('2026-12-26T20:00:00')).at).toEqual(ist('2026-12-28T09:00:00'));
    expect(pickupSlot(ist('2026-12-27T12:00:00')).at).toEqual(ist('2026-12-28T09:00:00'));
  });
});
