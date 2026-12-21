import { describe, expect, it } from 'vitest';
import { csbFor, exportProblems, ExportCheckInput, itemsTotal, valueNeedsConfirm } from './export-rules';

const base: ExportCheckInput = {
  originCountry: 'IN', destCountry: 'GB', docType: 'NDOX', exportType: 'COMMERCIAL', pieces: 1, igstPaid: false,
  items: [{ description: 'Cotton shirts', hsCode: '62052000', quantity: 10, unitValue: 400 }],
  customer: { iec: 'ABCDE1234F', adCode: '0510005', lutNo: 'AD0704', lutValidTill: new Date('2027-03-31'), gstin: '07ABCDE1234F1Z2' },
  today: '2026-12-20',
};

describe('export rules', () => {
  it('value confirm limits by currency', () => {
    expect(valueNeedsConfirm('USD', 801)).toBe(800);
    expect(valueNeedsConfirm('usd', 800)).toBeNull();
    expect(valueNeedsConfirm('GBP', 700)).toBe(658);
    expect(valueNeedsConfirm('INR', 1e9)).toBeNull();
  });
  it('CSB form from export type', () => {
    expect(csbFor('COMMERCIAL', 'NDOX', false)).toBe('CSB_V');
    expect(csbFor('GIFT', 'NDOX', true)).toBe('CSB_IV');
    expect(csbFor(null, 'DOX', true)).toBe('CSB_III');
    expect(csbFor(null, 'NDOX', true)).toBe('CSB_V');
  });
  it('a complete CSB V export passes; domestic and imports are not checked', () => {
    expect(exportProblems(base)).toEqual([]);
    expect(exportProblems({ ...base, destCountry: 'IN', items: [] })).toEqual([]);
    expect(exportProblems({ ...base, originCountry: 'GB', destCountry: 'IN', items: [] })).toEqual([]);
  });
  it('CSB V needs IEC, AD code, GSTIN, LUT or IGST, 8-digit HS codes', () => {
    const p = exportProblems({ ...base, customer: { iec: null, adCode: null, gstin: null, lutNo: null, lutValidTill: null }, items: [{ description: 'x', hsCode: '6205', quantity: 1, unitValue: 1 }] });
    expect(p).toHaveLength(5);
    expect(exportProblems({ ...base, customer: { ...base.customer, lutValidTill: new Date('2026-03-31') } })[0]).toMatch(/expired/);
    expect(exportProblems({ ...base, customer: { ...base.customer, lutNo: null }, igstPaid: true })[0]).toMatch(/IGST amount/);
    expect(exportProblems({ ...base, customer: { ...base.customer, lutNo: null }, igstPaid: true, items: [{ ...base.items[0], igstAmount: 720 }] })).toEqual([]);
  });
  it('bookings without export type are left to the customs filing', () => expect(exportProblems({ ...base, exportType: null, items: [] })).toEqual([]));
  it('e-commerce is one piece; parcels need items', () => {
    expect(exportProblems({ ...base, exportType: 'ECOMMERCE', pieces: 2 })).toContain('E-commerce exports go as one piece per AWB');
    expect(exportProblems({ ...base, exportType: 'GIFT', items: [] })[0]).toMatch(/Add the items/);
  });
  it('items total', () => expect(itemsTotal([{ quantity: 3, unitValue: 33.333 }, { quantity: 1, unitValue: 1 }])).toBe(101));
});
