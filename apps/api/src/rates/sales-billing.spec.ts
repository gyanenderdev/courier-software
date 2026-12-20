import { describe, expect, it } from 'vitest';
import { applySalesBilling, SalesBase } from './sales-billing';

const base: SalesBase = {
  chargeableWeight: 2.5,
  freight: 1000,
  fscPercent: 10,
  charges: [{ code: 'DOC', name: 'Docket', amount: 50, applyFsc: false, taxable: true }],
};
const n = (d: any) => Number(d.toString());

describe('applySalesBilling', () => {
  it('without changes it is the contract price', () => {
    const r = applySalesBilling(base, null, 18);
    expect(n(r.freight)).toBe(1000);
    expect(n(r.fuelSurcharge)).toBe(100);
    expect(n(r.taxableAmount)).toBe(1150);
    expect(n(r.gst)).toBe(207);
    expect(n(r.grandTotal)).toBe(1357);
    expect(r.manual).toBe(false);
  });

  it('manual freight and freight per kg', () => {
    expect(n(applySalesBilling(base, { freight: 800 }, 18).taxableAmount)).toBe(800 + 80 + 50);
    const r = applySalesBilling(base, { freightPerKg: 300 }, 18);
    expect(n(r.freight)).toBe(750);
    expect(r.manual).toBe(true);
  });

  it('FSC off for the customer', () => {
    const r = applySalesBilling(base, { fscPercent: 0 }, 18);
    expect(n(r.fuelSurcharge)).toBe(0);
    expect(n(r.taxableAmount)).toBe(1050);
  });

  it('FSC also on charges marked applyFsc', () => {
    const r = applySalesBilling(base, { charges: [{ code: 'ODA', name: 'ODA', amount: 200, applyFsc: true }] }, 18);
    expect(n(r.fuelSurcharge)).toBe(120);
    expect(n(r.otherCharges)).toBe(200);
  });

  it('discount % on freight plus flat discount', () => {
    const r = applySalesBilling(base, { discountPercent: 10, discountAmount: 25 }, 18);
    expect(n(r.discount)).toBe(125);
    expect(n(r.taxableAmount)).toBe(1150 - 125);
  });

  it('non-taxable charges stay outside GST', () => {
    const r = applySalesBilling(base, { charges: [{ code: 'DUTY', name: 'Duty', amount: 500, taxable: false }] }, 18);
    expect(n(r.taxableAmount)).toBe(1100);
    expect(n(r.nonTaxableAmount)).toBe(500);
    expect(n(r.grandTotal)).toBe(1100 + 198 + 500);
  });

  it('reverse calculation from grand total', () => {
    for (const total of [1357, 2000, 999.99, 1234.56]) {
      const r = applySalesBilling(base, { grandTotal: total, discountPercent: 5, charges: [...base.charges, { code: 'DUTY', name: 'Duty', amount: 100, taxable: false }] }, 18);
      expect(Math.abs(n(r.grandTotal) - total)).toBeLessThanOrEqual(0.01);
      expect(n(r.freight)).toBeGreaterThanOrEqual(0);
    }
    expect(n(applySalesBilling(base, { grandTotal: 1357 }, 18).freight)).toBe(1000);
  });

  it('reverse total below the charges is refused (freight never negative)', () => {
    expect(() => applySalesBilling(base, { grandTotal: 10 }, 18)).toThrow(/too low/);
  });

  it('rejects bad input', () => {
    expect(() => applySalesBilling(base, { freight: -1 }, 18)).toThrow();
    expect(() => applySalesBilling(base, { discountPercent: 120 }, 18)).toThrow();
    expect(() => applySalesBilling(base, { discountAmount: 5000 }, 18)).toThrow(/more than/);
    expect(() => applySalesBilling(base, { charges: [{ code: 'X', name: 'X', amount: -5 }] }, 18)).toThrow();
  });
});
