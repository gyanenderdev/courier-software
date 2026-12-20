/**
 * Courier customs rules (Courier Imports and Exports (Electronic Declaration and
 * Processing) Regulations, 2010, as amended; filed on ECCS).
 *
 *  Exports: CSB-III documents, CSB-IV gifts / samples, CSB-V commercial goods.
 *  Imports: CBE-XI documents, CBE-XII gifts / samples, CBE-XIII dutiable goods.
 *
 * Kept as plain functions so the checks are easy to test and to adjust once we
 * see the exact format the customs broker / ECCS upload expects.
 */

export type CustomsForm = 'CSB_III' | 'CSB_IV' | 'CSB_V' | 'CBE_XI' | 'CBE_XII' | 'CBE_XIII';
export type CustomsTax = 'LUT' | 'IGST_PAID' | 'NOT_APPLICABLE';

export const EXPORT_FORMS: CustomsForm[] = ['CSB_III', 'CSB_IV', 'CSB_V'];
export const IMPORT_FORMS: CustomsForm[] = ['CBE_XI', 'CBE_XII', 'CBE_XIII'];

export const FORM_LABEL: Record<CustomsForm, string> = {
  CSB_III: 'CSB-III (export documents)',
  CSB_IV: 'CSB-IV (export gifts / samples)',
  CSB_V: 'CSB-V (export commercial)',
  CBE_XI: 'CBE-XI (import documents)',
  CBE_XII: 'CBE-XII (import gifts / samples)',
  CBE_XIII: 'CBE-XIII (import dutiable)',
};

/** Courier mode limit per consignment, in rupees. */
export const COURIER_VALUE_LIMIT = 1_000_000;
/** Duty-free gift limit on courier imports (CBE-XII). */
export const IMPORT_GIFT_LIMIT = 10_000;

export const KYC_TYPES = ['AADHAAR', 'PAN', 'PASSPORT', 'VOTER_ID', 'DRIVING_LICENCE', 'GSTIN', 'IEC', 'OTHER'] as const;

export const direction = (form: CustomsForm) => (EXPORT_FORMS.includes(form) ? 'EXPORT' : 'IMPORT');

/** Shipments leaving India are exports, those arriving are imports; domestic ones have no customs. */
export function shipmentDirection(originCountry: string, destCountry: string): 'EXPORT' | 'IMPORT' | null {
  if (originCountry === 'IN' && destCountry !== 'IN') return 'EXPORT';
  if (originCountry !== 'IN' && destCountry === 'IN') return 'IMPORT';
  return null;
}

/** Best first guess of the form; staff can change it. */
export function suggestForm(s: { originCountry: string; destCountry: string; docType: string; valueInr: number; hasIec: boolean }): CustomsForm | null {
  const dir = shipmentDirection(s.originCountry, s.destCountry);
  if (!dir) return null;
  const docs = s.docType === 'DOX';
  if (dir === 'EXPORT') return docs ? 'CSB_III' : s.hasIec ? 'CSB_V' : 'CSB_IV';
  return docs ? 'CBE_XI' : s.valueInr <= IMPORT_GIFT_LIMIT ? 'CBE_XII' : 'CBE_XIII';
}

const round2 = (n: number) => Math.round(n * 100) / 100;
export const toInr = (valueFc: number, rate: number) => round2(valueFc * rate);

export interface CheckItem {
  description: string;
  hsCode?: string | null;
  quantity: number;
  unitValue: number;
}

export interface CheckInput {
  form: CustomsForm;
  docType: string;
  originCountry: string;
  destCountry: string;
  invoiceNo?: string | null;
  invoiceDate?: Date | string | null;
  currency: string;
  exchangeRate: number;
  invoiceValueFc: number;
  iec?: string | null;
  adCode?: string | null;
  gstin?: string | null;
  kycType?: string | null;
  kycNo?: string | null;
  taxStatus: CustomsTax;
  lutNo?: string | null;
  igstAmount: number;
  stateOfOrigin?: string | null;
  districtOfOrigin?: string | null;
  items: CheckItem[];
}

export interface Check {
  field: string;
  message: string;
  level: 'error' | 'warning';
}

const IEC_RE = /^[A-Z0-9]{10}$/;
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const HS8_RE = /^\d{8}$/;

/** Everything that would stop the entry being filed (errors) or is worth a second look (warnings). */
export function checkEntry(e: CheckInput): Check[] {
  const out: Check[] = [];
  const err = (field: string, message: string) => out.push({ field, message, level: 'error' });
  const warn = (field: string, message: string) => out.push({ field, message, level: 'warning' });

  const dir = shipmentDirection(e.originCountry, e.destCountry);
  if (!dir) err('form', 'Domestic shipment: no customs filing needed');
  else if (direction(e.form) !== dir) err('form', `${FORM_LABEL[e.form]} is for ${direction(e.form).toLowerCase()}s, but this shipment is an ${dir.toLowerCase()}`);

  const docsForm = e.form === 'CSB_III' || e.form === 'CBE_XI';
  if (docsForm && e.docType !== 'DOX') err('form', 'Documents form chosen but the AWB is booked as non-documents (NDOX)');
  if (!docsForm && e.docType === 'DOX') warn('form', 'AWB is booked as documents; documents normally go on CSB-III / CBE-XI');

  if (!(e.exchangeRate > 0)) err('exchangeRate', 'Exchange rate must be more than 0');
  if (!/^[A-Z]{3}$/.test(e.currency)) err('currency', 'Use a 3-letter currency code like USD');
  const valueInr = toInr(e.invoiceValueFc, e.exchangeRate);
  if (!docsForm && !(e.invoiceValueFc > 0)) err('invoiceValueFc', 'Enter the invoice value');
  if (valueInr > COURIER_VALUE_LIMIT) err('invoiceValueFc', `Value ₹${valueInr.toLocaleString('en-IN')} is above the ₹10 lakh courier limit; this needs a regular shipping bill / bill of entry`);

  if (!docsForm) {
    if (!e.items.length) err('items', 'Add at least one item');
    e.items.forEach((it, i) => {
      const n = `items.${i}`;
      if (!it.description?.trim()) err(n, `Item ${i + 1}: description missing`);
      if (!it.hsCode || !HS8_RE.test(it.hsCode)) err(n, `Item ${i + 1}: HS code must be 8 digits`);
      if (!(it.quantity > 0)) err(n, `Item ${i + 1}: quantity must be more than 0`);
    });
    const itemsTotal = round2(e.items.reduce((t, it) => t + it.quantity * it.unitValue, 0));
    if (e.items.length && Math.abs(itemsTotal - e.invoiceValueFc) > 0.5) {
      warn('items', `Items add up to ${itemsTotal} ${e.currency} but invoice value is ${e.invoiceValueFc} ${e.currency}`);
    }
  }

  const needKyc = e.form === 'CSB_IV' || e.form === 'CBE_XII' || e.form === 'CBE_XIII';
  if (needKyc && (!e.kycType || !e.kycNo?.trim())) err('kycNo', 'KYC document type and number are needed');

  if (e.form === 'CSB_V') {
    if (!e.iec || !IEC_RE.test(e.iec)) err('iec', 'IEC must be 10 characters');
    if (!e.adCode?.trim()) err('adCode', 'AD code (exporter’s bank) is needed for CSB-V');
    if (!e.gstin) err('gstin', 'GSTIN is needed for CSB-V');
    else if (!GSTIN_RE.test(e.gstin)) err('gstin', 'GSTIN format looks wrong');
    if (!e.invoiceNo?.trim()) err('invoiceNo', 'Export invoice number is needed');
    if (!e.invoiceDate) err('invoiceDate', 'Export invoice date is needed');
    if (!e.stateOfOrigin?.trim()) err('stateOfOrigin', 'State of origin is needed');
    if (!e.districtOfOrigin?.trim()) err('districtOfOrigin', 'District of origin is needed');
    if (e.taxStatus === 'NOT_APPLICABLE') err('taxStatus', 'Choose LUT or IGST paid');
    if (e.taxStatus === 'LUT' && !e.lutNo?.trim()) err('lutNo', 'LUT number is needed when exporting under LUT');
    if (e.taxStatus === 'IGST_PAID' && !(e.igstAmount > 0)) err('igstAmount', 'Enter the IGST amount paid');
  }

  if (e.form === 'CBE_XII' && valueInr > IMPORT_GIFT_LIMIT) {
    err('form', `CBE-XII is for gifts / samples up to ₹${IMPORT_GIFT_LIMIT.toLocaleString('en-IN')}; this is ₹${valueInr.toLocaleString('en-IN')}, use CBE-XIII`);
  }
  if (e.form === 'CBE_XIII' && e.iec && !IEC_RE.test(e.iec)) err('iec', 'IEC must be 10 characters');
  return out;
}

export const hasErrors = (checks: Check[]) => checks.some((c) => c.level === 'error');
