import { D, Decimal, money, Num } from '../common/money';

/**
 * Builds a Tally (TallyPrime / ERP 9) "Import Data" XML of accounting vouchers.
 * Sign rule in Tally XML: a debit line has ISDEEMEDPOSITIVE=Yes and a negative
 * AMOUNT, a credit line ISDEEMEDPOSITIVE=No and a positive AMOUNT. Every voucher
 * must add up to zero.
 */

export const DEFAULT_TALLY_SETTINGS = {
  tallyCompany: '',
  salesLedger: 'Courier Charges',
  cgstLedger: 'Output CGST',
  sgstLedger: 'Output SGST',
  igstLedger: 'Output IGST',
  roundOffLedger: 'Round Off',
  nonTaxableLedger: 'Reimbursement Charges',
  tdsReceivableLedger: 'TDS Receivable',
  purchaseLedger: 'Freight Purchase',
  inputGstLedger: 'Input GST',
  tdsPayableLedger: 'TDS Payable',
  bankLedgers: { CASH: 'Cash', CHEQUE: 'Bank', NEFT: 'Bank', UPI: 'Bank', CARD: 'Bank', OTHER: 'Bank' } as Record<string, string>,
  voucherTypes: { sales: 'Sales', creditNote: 'Credit Note', debitNote: 'Debit Note', receipt: 'Receipt', purchase: 'Purchase', payment: 'Payment' },
};
export type TallySettings = typeof DEFAULT_TALLY_SETTINGS;

export interface Line {
  ledger: string;
  /** positive = debit, negative = credit */
  amount: Decimal;
  bills?: { name: string; type: 'New Ref' | 'Agst Ref' | 'On Account'; amount: Decimal }[];
}

export interface Voucher {
  remoteId: string;
  type: string;
  date: Date;
  number: string;
  party: string;
  narration: string;
  reference?: string;
  lines: Line[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
/** Tally date in India time: YYYYMMDD */
export const tallyDate = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10).replace(/-/g, '');
const amt = (debit: boolean, v: Decimal) => (debit ? v.abs().neg() : v.abs()).toFixed(2);

export function voucherBalance(v: Voucher): Decimal {
  return v.lines.reduce((s, l) => s.add(l.amount), D(0));
}

/** Adds a round-off line so the voucher balances (only for paise-level differences). */
export function roundOff(lines: Line[], ledger: string): Line[] {
  const diff = money(lines.reduce((s, l) => s.add(l.amount), D(0)));
  if (diff.eq(0)) return lines;
  return [...lines, { ledger, amount: diff.neg() }];
}

function lineXml(l: Line): string {
  const debit = l.amount.gt(0);
  const bills = (l.bills ?? [])
    .map((b) => `<BILLALLOCATIONS.LIST><NAME>${esc(b.name)}</NAME><BILLTYPE>${b.type}</BILLTYPE><AMOUNT>${amt(debit, b.amount)}</AMOUNT></BILLALLOCATIONS.LIST>`)
    .join('');
  return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(l.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amt(debit, l.amount)}</AMOUNT>${bills}</ALLLEDGERENTRIES.LIST>`;
}

function voucherXml(v: Voucher): string {
  const d = tallyDate(v.date);
  return [
    `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER REMOTEID="${esc(v.remoteId)}" VCHTYPE="${esc(v.type)}" ACTION="Create" OBJVIEW="Accounting Voucher View">`,
    `<DATE>${d}</DATE><EFFECTIVEDATE>${d}</EFFECTIVEDATE><VOUCHERTYPENAME>${esc(v.type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(v.number)}</VOUCHERNUMBER>`,
    `<PARTYLEDGERNAME>${esc(v.party)}</PARTYLEDGERNAME>${v.reference ? `<REFERENCE>${esc(v.reference)}</REFERENCE>` : ''}<NARRATION>${esc(v.narration)}</NARRATION>`,
    `<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>`,
    ...v.lines.filter((l) => !l.amount.eq(0)).map(lineXml),
    `</VOUCHER></TALLYMESSAGE>`,
  ].join('');
}

function envelope(report: 'Vouchers' | 'All Masters', company: string, body: string[]): string {
  const vars = company ? `<STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>${report}</REPORTNAME>${vars}</REQUESTDESC><REQUESTDATA>\n${body.join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`;
}

export function vouchersXml(company: string, vouchers: Voucher[]): string {
  return envelope('Vouchers', company, vouchers.map(voucherXml));
}

export interface PartyMaster {
  name: string;
  group: 'Sundry Debtors' | 'Sundry Creditors';
  gstin?: string | null;
  state?: string | null;
  address?: string | null;
  pincode?: string | null;
}

/** Party ledgers so the vouchers find them. Importing an existing ledger updates it. */
export function mastersXml(company: string, parties: PartyMaster[]): string {
  return envelope(
    'All Masters',
    company,
    parties.map(
      (p) =>
        `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${esc(p.name)}"><NAME.LIST><NAME>${esc(p.name)}</NAME></NAME.LIST><PARENT>${p.group}</PARENT><ISBILLWISEON>Yes</ISBILLWISEON>` +
        (p.address ? `<ADDRESS.LIST><ADDRESS>${esc(p.address)}</ADDRESS></ADDRESS.LIST>` : '') +
        (p.state ? `<LEDSTATENAME>${esc(p.state)}</LEDSTATENAME>` : '') +
        (p.pincode ? `<PINCODE>${esc(p.pincode)}</PINCODE>` : '') +
        (p.gstin ? `<PARTYGSTIN>${esc(p.gstin)}</PARTYGSTIN><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>` : `<GSTREGISTRATIONTYPE>Unregistered/Consumer</GSTREGISTRATIONTYPE>`) +
        `</LEDGER></TALLYMESSAGE>`,
    ),
  );
}

// ---------- voucher builders ----------

type Tax = { taxableAmount: Num; cgst: Num; sgst: Num; igst: Num; total: Num; nonTaxableAmount?: Num };

/** Sales invoice / debit note: party Dr total; income and output taxes Cr. */
export function salesLines(s: TallySettings, party: string, billNo: string, t: Tax, billType: 'New Ref' | 'Agst Ref' = 'New Ref'): Line[] {
  const total = money(t.total);
  return roundOff(
    [
      { ledger: party, amount: total, bills: [{ name: billNo, type: billType, amount: total }] },
      { ledger: s.salesLedger, amount: money(t.taxableAmount).neg() },
      { ledger: s.cgstLedger, amount: money(t.cgst).neg() },
      { ledger: s.sgstLedger, amount: money(t.sgst).neg() },
      { ledger: s.igstLedger, amount: money(t.igst).neg() },
      // charges outside GST (duty, reimbursements)
      ...(D(t.nonTaxableAmount ?? 0).isZero() ? [] : [{ ledger: s.nonTaxableLedger ?? 'Reimbursement Charges', amount: money(t.nonTaxableAmount!).neg() }]),
    ],
    s.roundOffLedger,
  );
}

/** Credit note: the mirror of a sale, against the original invoice when known. */
export function creditNoteLines(s: TallySettings, party: string, againstInvoice: string | null, noteNo: string, t: Tax): Line[] {
  return salesLines(s, party, againstInvoice ?? noteNo, t, againstInvoice ? 'Agst Ref' : 'New Ref').map((l) => ({
    ...l,
    amount: l.amount.neg(),
    bills: l.bills?.map((b) => ({ ...b, amount: b.amount })),
  }));
}

/** Receipt: bank Dr amount, TDS receivable Dr TDS, party Cr both, set against invoices. */
export function receiptLines(s: TallySettings, party: string, bank: string, amount: Num, tds: Num, allocations: { invoiceNo: string; amount: Num }[]): Line[] {
  const received = money(amount);
  const tdsAmt = money(tds);
  const credit = received.add(tdsAmt);
  const allocated = allocations.reduce((x, a) => x.add(a.amount), D(0));
  const bills: Line['bills'] = allocations.map((a) => ({ name: a.invoiceNo, type: 'Agst Ref' as const, amount: money(a.amount) }));
  const onAccount = money(credit.sub(allocated));
  if (onAccount.gt(0)) bills.push({ name: 'On Account', type: 'On Account', amount: onAccount });
  return [
    { ledger: bank, amount: received },
    { ledger: s.tdsReceivableLedger, amount: tdsAmt },
    { ledger: party, amount: credit.neg(), bills },
  ];
}

/** Vendor bill: purchase and input GST Dr, vendor Cr total. */
export function purchaseLines(s: TallySettings, vendor: string, billNo: string, b: { taxableAmount: Num; gstAmount: Num; total: Num }): Line[] {
  const total = money(b.total);
  return roundOff(
    [
      { ledger: s.purchaseLedger, amount: money(b.taxableAmount) },
      { ledger: s.inputGstLedger, amount: money(b.gstAmount) },
      { ledger: vendor, amount: total.neg(), bills: [{ name: billNo, type: 'New Ref', amount: total }] },
    ],
    s.roundOffLedger,
  );
}

/** Vendor payment: vendor Dr (paid + TDS), bank Cr paid, TDS payable Cr TDS. */
export function paymentLines(s: TallySettings, vendor: string, bank: string, amount: Num, tds: Num): Line[] {
  const paid = money(amount);
  const tdsAmt = money(tds);
  const debit = paid.add(tdsAmt);
  return [
    { ledger: vendor, amount: debit, bills: [{ name: 'On Account', type: 'On Account', amount: debit }] },
    { ledger: bank, amount: paid.neg() },
    { ledger: s.tdsPayableLedger, amount: tdsAmt.neg() },
  ];
}

/** Settings with defaults filled in for anything not saved yet. */
export function withDefaults(saved: unknown): TallySettings {
  const s = (saved ?? {}) as Partial<TallySettings>;
  return {
    ...DEFAULT_TALLY_SETTINGS,
    ...Object.fromEntries(Object.entries(s).filter(([, v]) => v !== '' && v !== null && v !== undefined)),
    bankLedgers: { ...DEFAULT_TALLY_SETTINGS.bankLedgers, ...(s.bankLedgers ?? {}) },
    voucherTypes: { ...DEFAULT_TALLY_SETTINGS.voucherTypes, ...(s.voucherTypes ?? {}) },
  } as TallySettings;
}
