import { describe, expect, it } from 'vitest';
import { buildIrnPayload, canCancelIrn, EInvoiceDoc, financialYear, irnHash, irpDate, notApplicable, payloadProblems, tooOldToReport } from './irn-payload';

const doc = (o: Partial<EInvoiceDoc> = {}): EInvoiceDoc => ({
  docType: 'INV',
  docNo: 'HQ/26/00012',
  docDate: new Date('2026-12-20T05:00:00Z'),
  seller: { gstin: '07AAACC1234D1ZE', name: 'Committed Cargo Care Ltd', address: 'Mahipalpur, New Delhi', city: 'New Delhi', pincode: '110037' },
  buyer: { gstin: '27ABCDE1234F1Z0', name: 'Demo Exports', address: 'Andheri East', city: 'Mumbai', pincode: '400069', country: 'IN' },
  grossAmount: 1100,
  discount: 100,
  taxableAmount: 1000,
  gstRate: 18,
  cgst: 0,
  sgst: 0,
  igst: 180,
  nonTaxable: 50,
  total: 1230,
  ...o,
});

describe('e-invoice payload', () => {
  it('builds the IRP 1.1 JSON for an inter-state B2B invoice', () => {
    const p = buildIrnPayload(doc());
    expect(p.TranDtls).toEqual({ TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' });
    expect(p.DocDtls).toEqual({ Typ: 'INV', No: 'HQ/26/00012', Dt: '20/12/2026' });
    expect(p.SellerDtls).toMatchObject({ Gstin: '07AAACC1234D1ZE', Pin: 110037, Stcd: '07' });
    expect(p.BuyerDtls).toMatchObject({ Gstin: '27ABCDE1234F1Z0', Pos: '27', Stcd: '27', Pin: 400069 });
    expect(p.ItemList[0]).toMatchObject({ IsServc: 'Y', HsnCd: '996812', TotAmt: 1100, Discount: 100, AssAmt: 1000, GstRt: 18, IgstAmt: 180, TotItemVal: 1180 });
    expect(p.ValDtls).toEqual({ AssVal: 1000, CgstVal: 0, SgstVal: 0, IgstVal: 180, OthChrg: 50, RndOffAmt: 0, TotInvVal: 1230 });
    expect(payloadProblems(doc())).toEqual([]);
  });

  it('marks a foreign customer as export and a customer without GSTIN as B2C', () => {
    const exp = buildIrnPayload(doc({ buyer: { name: 'Smith Retail Pty', address: '1 George St', city: 'Sydney', country: 'AU' }, igst: 0, total: 1050 }));
    expect(exp.TranDtls.SupTyp).toBe('EXPWOP');
    expect(exp.BuyerDtls).toMatchObject({ Gstin: 'URP', Pos: '96', Pin: 999999 });
    expect(exp.ExpDtls).toEqual({ CntCode: 'AU' });
    expect(notApplicable(doc({ buyer: { name: 'Walk-in', country: 'IN' } }))).toMatch(/B2C/);
    expect(notApplicable(doc())).toBeNull();
  });

  it('lists what the IRP would reject', () => {
    const bad = payloadProblems(doc({ docNo: '0HQ/2026/000000012', buyer: { gstin: '27ABCDE1234F1Z', name: 'AB', address: 'x', pincode: '0400', country: 'IN' }, total: 999, cgst: 90 }));
    expect(bad.join(' | ')).toMatch(/GSTIN is missing or not valid/);
    expect(bad.join(' | ')).toMatch(/pincode must be 6 digits/);
    expect(bad.join(' | ')).toMatch(/not allowed on the IRP/);
    expect(bad.join(' | ')).toMatch(/legal name/);
    expect(bad.join(' | ')).toMatch(/does not match/);
    expect(bad.join(' | ')).toMatch(/either IGST or CGST/);
    expect(payloadProblems(doc({ docType: 'CRN' }))).toContain('A credit / debit note must refer to its original invoice');
    expect(payloadProblems(doc({ buyer: { ...doc().buyer, gstin: '07AAACC1234D1ZE' } }))).toContain('Customer GSTIN is the same as the company GSTIN');
  });

  it('notes carry the original invoice', () => {
    const p = buildIrnPayload(doc({ docType: 'CRN', docNo: 'CN/HQ/00001', refInvoice: { no: 'HQ/26/00012', date: new Date('2026-12-01T00:00:00Z') } }));
    expect(p.DocDtls.Typ).toBe('CRN');
    expect(p.RefDtls).toEqual({ PrecDocDtls: [{ InvNo: 'HQ/26/00012', InvDt: '01/12/2026' }] });
  });

  it('dates, financial year, IRN hash and time limits', () => {
    expect(irpDate(new Date('2026-03-31T20:00:00Z'))).toBe('01/04/2026'); // already 1 April in India
    expect(financialYear(new Date('2026-03-31T10:00:00Z'))).toBe('2025-26');
    expect(financialYear(new Date('2026-04-01T10:00:00Z'))).toBe('2026-27');
    const h = irnHash('07AAACC1234D1ZE', 'INV', 'hq/26/1', new Date('2026-12-20'));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(irnHash('07AAACC1234D1ZE', 'INV', 'HQ/26/1', new Date('2026-12-21')));
    const ack = new Date('2026-12-20T10:00:00Z');
    expect(canCancelIrn(ack, new Date('2026-12-21T09:59:00Z'))).toBe(true);
    expect(canCancelIrn(ack, new Date('2026-12-21T10:01:00Z'))).toBe(false);
    expect(tooOldToReport(new Date('2026-11-01'), new Date('2026-12-20'))).toBe(true);
    expect(tooOldToReport(new Date('2026-12-01'), new Date('2026-12-20'))).toBe(false);
  });
});
