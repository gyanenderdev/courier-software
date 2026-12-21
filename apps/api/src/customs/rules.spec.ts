import { describe, expect, it } from 'vitest';
import { checkEntry, CheckInput, hasErrors, shipmentDirection, suggestForm, toInr } from './rules';

const base: CheckInput = {
  form: 'CSB_V',
  docType: 'NDOX',
  originCountry: 'IN',
  destCountry: 'US',
  invoiceNo: 'EXP/1',
  invoiceDate: '2026-12-20',
  currency: 'USD',
  exchangeRate: 85,
  invoiceValueFc: 100,
  iec: 'ABCDE1234F',
  adCode: '0510005',
  gstin: '07AAAAA0000A1Z4',
  taxStatus: 'LUT',
  lutNo: 'AD070426000001X',
  igstAmount: 0,
  stateOfOrigin: 'Delhi',
  districtOfOrigin: 'New Delhi',
  items: [{ description: 'Cotton shirts', hsCode: '62052000', quantity: 4, unitValue: 25 }],
};

describe('customs rules', () => {
  it('works out direction from countries', () => {
    expect(shipmentDirection('IN', 'US')).toBe('EXPORT');
    expect(shipmentDirection('AE', 'IN')).toBe('IMPORT');
    expect(shipmentDirection('IN', 'IN')).toBeNull();
  });

  it('suggests a form', () => {
    expect(suggestForm({ originCountry: 'IN', destCountry: 'GB', docType: 'DOX', valueInr: 0, hasIec: true })).toBe('CSB_III');
    expect(suggestForm({ originCountry: 'IN', destCountry: 'GB', docType: 'NDOX', valueInr: 5000, hasIec: true })).toBe('CSB_V');
    expect(suggestForm({ originCountry: 'IN', destCountry: 'GB', docType: 'NDOX', valueInr: 5000, hasIec: false })).toBe('CSB_IV');
    expect(suggestForm({ originCountry: 'US', destCountry: 'IN', docType: 'NDOX', valueInr: 8000, hasIec: false })).toBe('CBE_XII');
    expect(suggestForm({ originCountry: 'US', destCountry: 'IN', docType: 'NDOX', valueInr: 80000, hasIec: false })).toBe('CBE_XIII');
  });

  it('passes a complete CSB-V', () => {
    expect(checkEntry(base)).toEqual([]);
    expect(toInr(100, 85)).toBe(8500);
  });

  it('flags missing CSB-V KYC and tax details', () => {
    const c = checkEntry({ ...base, iec: 'X', adCode: '', gstin: null, lutNo: '', stateOfOrigin: '' });
    expect(c.map((x) => x.field)).toEqual(expect.arrayContaining(['iec', 'adCode', 'gstin', 'lutNo', 'stateOfOrigin']));
    expect(hasErrors(c)).toBe(true);
    expect(checkEntry({ ...base, taxStatus: 'IGST_PAID', igstAmount: 0 }).some((x) => x.field === 'igstAmount')).toBe(true);
  });

  it('needs 8 digit HS codes and warns when items do not add up', () => {
    const c = checkEntry({ ...base, items: [{ description: 'Shirt', hsCode: '6205', quantity: 1, unitValue: 10 }] });
    expect(c.find((x) => x.field === 'items.0')?.level).toBe('error');
    expect(c.find((x) => x.field === 'items')?.level).toBe('warning');
  });

  it('enforces the 10 lakh courier limit and the import gift limit', () => {
    expect(checkEntry({ ...base, invoiceValueFc: 12000 }).some((x) => x.message.includes('10 lakh'))).toBe(true);
    const gift: CheckInput = { ...base, form: 'CBE_XII', originCountry: 'US', destCountry: 'IN', kycType: 'AADHAAR', kycNo: '1234', exchangeRate: 85, invoiceValueFc: 200, items: [{ description: 'Gift', hsCode: '95030030', quantity: 1, unitValue: 200 }] };
    expect(checkEntry(gift).some((x) => x.field === 'form' && x.message.includes('CBE-XIII'))).toBe(true);
  });

  it('rejects an export form on an import', () => {
    expect(checkEntry({ ...base, originCountry: 'US', destCountry: 'IN' }).some((x) => x.field === 'form')).toBe(true);
  });

  it('accepts documents without items', () => {
    expect(checkEntry({ ...base, form: 'CSB_III', docType: 'DOX', invoiceValueFc: 0, items: [] })).toEqual([]);
  });
});
