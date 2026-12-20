import { createHash } from 'node:crypto';

/**
 * GST e-invoice JSON (IRP schema version 1.1) for a courier tax invoice or a
 * credit / debit note, and the checks the IRP would refuse it for. Kept free
 * of the database so it can be unit tested.
 */

export const COURIER_SAC = '996812';
export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** IRP document number: up to 16 characters, letters, digits, / and -, not starting with 0, / or -. */
export const DOC_NO_RE = /^[A-Za-z1-9][A-Za-z0-9/-]{0,15}$/;
export const CANCEL_REASONS = { '1': 'Duplicate', '2': 'Data entry mistake', '3': 'Order cancelled', '4': 'Others' } as const;
export const GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

export type DocType = 'INV' | 'CRN' | 'DBN';
export interface Party {
  gstin?: string | null;
  name: string;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  country?: string | null;
  /** 2-digit state code; taken from the GSTIN when not given */
  stateCode?: string | null;
}
export interface EInvoiceDoc {
  docType: DocType;
  docNo: string;
  docDate: Date;
  seller: Party;
  buyer: Party;
  /** before discount */
  grossAmount: number;
  discount: number;
  taxableAmount: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** duty / reimbursements outside GST */
  nonTaxable: number;
  total: number;
  /** original invoice for a note (PrecDocDtls) */
  refInvoice?: { no: string; date: Date } | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** dd/mm/yyyy in India time, as the IRP wants it. */
export function irpDate(d: Date) {
  const ist = new Date(d.getTime() + 330 * 60_000);
  return `${String(ist.getUTCDate()).padStart(2, '0')}/${String(ist.getUTCMonth() + 1).padStart(2, '0')}/${ist.getUTCFullYear()}`;
}

/** Indian financial year of a date, e.g. 2026-27. */
export function financialYear(d: Date) {
  const ist = new Date(d.getTime() + 330 * 60_000);
  const y = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}

/** IRN = SHA-256 of supplier GSTIN, financial year, document type and number (as the IRP makes it). */
export function irnHash(sellerGstin: string, docType: DocType, docNo: string, docDate: Date) {
  return createHash('sha256').update(`${sellerGstin}${financialYear(docDate)}${docType}${docNo.toUpperCase()}`).digest('hex');
}

const pin = (p?: string | null) => (p ?? '').replace(/\s/g, '');
const stateOf = (p: Party) => p.stateCode || p.gstin?.slice(0, 2) || '';
const isExport = (b: Party) => !!b.country && b.country.toUpperCase() !== 'IN';

/** Supply type: B2B for a registered Indian buyer, export with / without IGST for a foreign one. */
export function supplyType(doc: Pick<EInvoiceDoc, 'buyer' | 'igst'>) {
  if (isExport(doc.buyer)) return doc.igst > 0 ? 'EXPWP' : 'EXPWOP';
  return 'B2B';
}

/** Why the doc needs no e-invoice at all (null = it does). */
export function notApplicable(doc: Pick<EInvoiceDoc, 'buyer'>): string | null {
  if (!isExport(doc.buyer) && !doc.buyer.gstin) return 'Customer has no GSTIN (B2C): no e-invoice needed';
  return null;
}

/** Problems the IRP would reject the document for. Empty = OK to send. */
export function payloadProblems(doc: EInvoiceDoc): string[] {
  const p: string[] = [];
  const s = doc.seller;
  const b = doc.buyer;
  if (!s.gstin || !GSTIN_RE.test(s.gstin)) p.push('Company GSTIN is missing or not valid');
  if (!isExport(b)) {
    if (!b.gstin || !GSTIN_RE.test(b.gstin)) p.push('Customer GSTIN is missing or not valid');
    else if (b.gstin === s.gstin) p.push('Customer GSTIN is the same as the company GSTIN');
    if (!/^[1-9][0-9]{5}$/.test(pin(b.pincode))) p.push('Customer pincode must be 6 digits');
  }
  if (!/^[1-9][0-9]{5}$/.test(pin(s.pincode))) p.push('Company pincode must be 6 digits (set it in the e-invoice settings)');
  if (!DOC_NO_RE.test(doc.docNo)) p.push(`Document no. ${doc.docNo} is not allowed on the IRP (max 16 characters: letters, digits, / and -, not starting with 0, / or -)`);
  if ((s.address ?? '').trim().length < 1) p.push('Company address is missing');
  if ((b.address ?? '').trim().length < 1) p.push('Customer address is missing');
  if (b.name.trim().length < 3) p.push('Customer legal name must be at least 3 characters');
  if (!GST_RATES.includes(doc.gstRate)) p.push(`GST rate ${doc.gstRate}% is not a GST rate`);
  if (doc.taxableAmount <= 0 && doc.nonTaxable <= 0) p.push('Nothing to report: taxable value is zero');
  const sum = r2(doc.taxableAmount + doc.cgst + doc.sgst + doc.igst + doc.nonTaxable);
  if (Math.abs(sum - doc.total) > 1) p.push(`Total ${doc.total} does not match taxable + GST + other charges (${sum})`);
  if (Math.abs(r2(doc.grossAmount - doc.discount) - doc.taxableAmount) > 0.01) p.push('Taxable value must be gross amount less discount');
  if (doc.igst > 0 && (doc.cgst > 0 || doc.sgst > 0)) p.push('An invoice has either IGST or CGST + SGST, not both');
  if (doc.docType !== 'INV' && !doc.refInvoice) p.push('A credit / debit note must refer to its original invoice');
  return p;
}

/** The JSON body for the IRP "Generate IRN" call. */
export function buildIrnPayload(doc: EInvoiceDoc) {
  const s = doc.seller;
  const b = doc.buyer;
  const exp = isExport(b);
  const line = (v: string | null | undefined, max = 100) => (v ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || undefined;
  const sellerState = stateOf(s);
  const buyerState = exp ? '96' : stateOf(b);
  return {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: supplyType(doc), RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: doc.docType, No: doc.docNo.toUpperCase(), Dt: irpDate(doc.docDate) },
    SellerDtls: { Gstin: s.gstin, LglNm: line(s.name), Addr1: line(s.address), Loc: line(s.city, 50) ?? line(s.address, 50), Pin: Number(pin(s.pincode)), Stcd: sellerState },
    BuyerDtls: {
      Gstin: exp ? 'URP' : b.gstin,
      LglNm: line(b.name),
      Pos: buyerState,
      Addr1: line(b.address),
      Loc: line(b.city, 50) ?? line(b.address, 50),
      Pin: exp ? 999999 : Number(pin(b.pincode)),
      Stcd: buyerState,
    },
    ...(exp ? { ExpDtls: { CntCode: b.country!.toUpperCase() } } : {}),
    ...(doc.refInvoice ? { RefDtls: { PrecDocDtls: [{ InvNo: doc.refInvoice.no, InvDt: irpDate(doc.refInvoice.date) }] } } : {}),
    ItemList: [
      {
        SlNo: '1',
        PrdDesc: 'Courier services',
        IsServc: 'Y',
        HsnCd: COURIER_SAC,
        Qty: 1,
        Unit: 'OTH',
        UnitPrice: r2(doc.grossAmount),
        TotAmt: r2(doc.grossAmount),
        Discount: r2(doc.discount),
        AssAmt: r2(doc.taxableAmount),
        GstRt: doc.gstRate,
        IgstAmt: r2(doc.igst),
        CgstAmt: r2(doc.cgst),
        SgstAmt: r2(doc.sgst),
        TotItemVal: r2(doc.taxableAmount + doc.cgst + doc.sgst + doc.igst),
      },
    ],
    ValDtls: {
      AssVal: r2(doc.taxableAmount),
      CgstVal: r2(doc.cgst),
      SgstVal: r2(doc.sgst),
      IgstVal: r2(doc.igst),
      OthChrg: r2(doc.nonTaxable),
      RndOffAmt: r2(doc.total - (doc.taxableAmount + doc.cgst + doc.sgst + doc.igst + doc.nonTaxable)),
      TotInvVal: r2(doc.total),
    },
  };
}

/** IRN can be cancelled on the IRP only within 24 hours of generation. */
export function canCancelIrn(ackDate: Date, now = new Date()) {
  return now.getTime() - ackDate.getTime() <= 24 * 3600_000;
}

/** Taxpayers with turnover of 10 crore or more must report within 30 days of the document date. */
export function tooOldToReport(docDate: Date, now = new Date()) {
  return now.getTime() - docDate.getTime() > 30 * 24 * 3600_000;
}
