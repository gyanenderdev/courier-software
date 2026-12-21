import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AddressSchema } from '../shipments/shipments.schemas';
import { check, fmt, isGstin, pincodeIssue } from './validators';

describe('format rules', () => {
  it('GSTIN checks format and the check character', () => {
    expect(isGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(isGstin('27AAPFU0939F1ZW')).toBe(false);
    expect(isGstin('99AAPFU0939F1ZV')).toBe(false);
  });
  it.each([
    ['pan', 'ABCDE1234F', 'ABCD1234F'], ['ifsc', 'HDFC0001234', 'HDFC1001234'], ['iec', 'ABCDE1234F', 'ABC12'],
    ['cin', 'U72900DL2015PTC123456', 'U72900DL2015PT123456'], ['phone', '+91 98100-12345', '98ab12'], ['hsCode', '62052000', '620'],
    ['country', 'AU', 'XZ'], ['stateCode', '07', '40'],
  ] as const)('%s', (rule, good, bad) => {
    expect(check(rule, good)).toBeNull();
    expect(check(rule, bad)).toBeTruthy();
  });
  it('pincode is 6 digits only in India', () => {
    expect(pincodeIssue('IN', '110020')).toBeNull();
    expect(pincodeIssue('IN', '2000')).toBeTruthy();
    expect(pincodeIssue('AU', '2000')).toBeNull();
    expect(pincodeIssue('GB', 'SW1A 1AA')).toBeNull();
  });
  it('fmt() upper-cases, trims and turns empty into null', () => {
    const s = z.object({ gstin: fmt('gstin') });
    expect(s.parse({ gstin: ' 27aapfu0939f1zv ' })).toEqual({ gstin: '27AAPFU0939F1ZV' });
    expect(s.parse({ gstin: '' })).toEqual({ gstin: null });
    expect(s.safeParse({ gstin: '27AAPFU0939F1ZX' }).success).toBe(false);
  });
  it('address: Indian pincode and GSTIN tax id', () => {
    const base = { name: 'A', phone: '9810012345', line1: 'x', city: 'Delhi', country: 'in' };
    expect(AddressSchema.safeParse({ ...base, pincode: '110020', taxId: '27AAPFU0939F1ZV' }).success).toBe(true);
    const bad = AddressSchema.safeParse({ ...base, pincode: '1100', taxId: '27AAPFU0939F1ZX' });
    expect(bad.success).toBe(false);
    expect(bad.error!.issues.map((i) => i.path.join('.')).sort()).toEqual(['pincode', 'taxId']);
  });
});
