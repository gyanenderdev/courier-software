import { describe, expect, it } from 'vitest';
import { D } from '../common/money';
import { creditNoteLines, DEFAULT_TALLY_SETTINGS as S, mastersXml, paymentLines, purchaseLines, receiptLines, salesLines, tallyDate, voucherBalance, vouchersXml, withDefaults } from './xml';

const sum = (lines: { amount: any }[]) => lines.reduce((s, l) => s.add(l.amount), D(0)).toNumber();

describe('Tally vouchers', () => {
  it('sales invoice balances, with round off for paise', () => {
    const l = salesLines(S, 'Demo Exports', 'INV/1', { taxableAmount: 1000, cgst: 90, sgst: 90, igst: 0, total: 1180 });
    expect(sum(l)).toBe(0);
    expect(l.find((x) => x.ledger === 'Demo Exports')!.amount.toNumber()).toBe(1180); // debit
    expect(l.find((x) => x.ledger === 'Courier Charges')!.amount.toNumber()).toBe(-1000);
    const r = salesLines(S, 'P', 'INV/2', { taxableAmount: 100.5, cgst: 0, sgst: 0, igst: 18.09, total: 119 });
    expect(sum(r)).toBe(0);
    expect(r.find((x) => x.ledger === 'Round Off')!.amount.toNumber()).toBeCloseTo(-0.41, 2);
  });

  it('credit note mirrors the sale against the invoice', () => {
    const l = creditNoteLines(S, 'Demo Exports', 'INV/1', 'CN/1', { taxableAmount: 100, cgst: 9, sgst: 9, igst: 0, total: 118 });
    expect(sum(l)).toBe(0);
    const party = l.find((x) => x.ledger === 'Demo Exports')!;
    expect(party.amount.toNumber()).toBe(-118); // credit
    expect(party.bills).toEqual([{ name: 'INV/1', type: 'Agst Ref', amount: D(118) }]);
  });

  it('receipt with TDS settles invoices and puts the rest on account', () => {
    const l = receiptLines(S, 'Demo Exports', 'HDFC Bank', 9000, 300, [{ invoiceNo: 'INV/1', amount: 5000 }]);
    expect(sum(l)).toBe(0);
    const party = l.find((x) => x.ledger === 'Demo Exports')!;
    expect(party.amount.toNumber()).toBe(-9300);
    expect(party.bills!.map((b) => [b.name, b.type, b.amount.toNumber()])).toEqual([['INV/1', 'Agst Ref', 5000], ['On Account', 'On Account', 4300]]);
  });

  it('vendor bill and payment balance', () => {
    expect(sum(purchaseLines(S, 'HPL', 'B-9', { taxableAmount: 5000, gstAmount: 900, total: 5900 }))).toBe(0);
    const p = paymentLines(S, 'HPL', 'Bank', 5800, 100);
    expect(sum(p)).toBe(0);
    expect(p[0].amount.toNumber()).toBe(5900);
  });

  it('writes Tally XML with signs, India dates and escaping', () => {
    const lines = salesLines(S, 'A & B <Exports>', 'INV/1', { taxableAmount: 1000, cgst: 0, sgst: 0, igst: 180, total: 1180 });
    const v = { remoteId: 'inv-1', type: 'Sales', date: new Date('2026-12-19T20:00:00Z'), number: 'INV/1', party: 'A & B <Exports>', narration: 'Courier "Dec"', lines };
    expect(voucherBalance(v).toNumber()).toBe(0);
    const xml = vouchersXml('Committed Cargo', [v]);
    expect(xml).toContain('<SVCURRENTCOMPANY>Committed Cargo</SVCURRENTCOMPANY>');
    expect(xml).toContain('<DATE>20261220</DATE>'); // 01:30 IST next day
    expect(xml).toContain('<LEDGERNAME>A &amp; B &lt;Exports&gt;</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-1180.00</AMOUNT>');
    expect(xml).toContain('<BILLALLOCATIONS.LIST><NAME>INV/1</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>-1180.00</AMOUNT>');
    expect(xml).toContain('<LEDGERNAME>Output IGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>180.00</AMOUNT>');
    expect(xml).not.toContain('Output CGST'); // zero lines left out
    expect(xml).toContain('Courier &quot;Dec&quot;');
    expect(tallyDate(new Date('2026-12-19T18:29:00Z'))).toBe('20261219');
  });

  it('writes party masters and fills settings defaults', () => {
    const x = mastersXml('', [{ name: 'Demo', group: 'Sundry Debtors', gstin: '07ABCDE1234F1Z5', state: 'Delhi' }, { name: 'HPL', group: 'Sundry Creditors' }]);
    expect(x).toContain('<REPORTNAME>All Masters</REPORTNAME>');
    expect(x).not.toContain('SVCURRENTCOMPANY');
    expect(x).toContain('<PARENT>Sundry Debtors</PARENT>');
    expect(x).toContain('<PARTYGSTIN>07ABCDE1234F1Z5</PARTYGSTIN>');
    const s = withDefaults({ salesLedger: 'Freight Income', bankLedgers: { NEFT: 'HDFC' }, cgstLedger: '' });
    expect([s.salesLedger, s.cgstLedger, s.bankLedgers.NEFT, s.bankLedgers.CASH]).toEqual(['Freight Income', 'Output CGST', 'HDFC', 'Cash']);
  });
});
