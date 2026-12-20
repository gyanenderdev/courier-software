/**
 * Export checks from ITD's booking form. Pure functions.
 */

/** ITD asks "are you sure?" above these declared values (about Rs 70,000). */
export const VALUE_CONFIRM_LIMITS: Record<string, number> = { USD: 800, EUR: 800, GBP: 658, AED: 2938, PKR: 220_925 };

export const EXPORT_TYPES = ['COMMERCIAL', 'SAMPLE', 'GIFT', 'PERSONAL', 'ECOMMERCE', 'DOCUMENT'] as const;
export const INCOTERMS = ['DAP', 'DDP', 'DDU', 'EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP'] as const;
export const CSB_FORMS = ['CSB_III', 'CSB_IV', 'CSB_V'] as const;

export function valueNeedsConfirm(currency: string, value: number): number | null {
  const limit = VALUE_CONFIRM_LIMITS[currency.toUpperCase()];
  return limit !== undefined && value > limit ? limit : null;
}

/** CSB form from the export type, when the user did not pick one. */
export function csbFor(exportType: string | null | undefined, docType: string, hasIec: boolean): (typeof CSB_FORMS)[number] {
  if (docType === 'DOX' || exportType === 'DOCUMENT') return 'CSB_III';
  if (exportType === 'COMMERCIAL' || exportType === 'ECOMMERCE') return 'CSB_V';
  if (exportType === 'SAMPLE' || exportType === 'GIFT' || exportType === 'PERSONAL') return 'CSB_IV';
  return hasIec ? 'CSB_V' : 'CSB_IV';
}

export interface ExportCheckInput {
  originCountry: string;
  destCountry: string;
  docType: string;
  exportType?: string | null;
  csbForm?: string | null;
  pieces: number;
  igstPaid: boolean;
  items: { description: string; hsCode?: string | null; quantity: number; unitValue: number; igstAmount?: number | null }[];
  customer: { iec: string | null; adCode: string | null; lutNo: string | null; lutValidTill: Date | null; gstin: string | null };
  today: string; // YYYY-MM-DD India
}

/** Problems that stop an export booking (empty = fine). Non-exports return []. */
export function exportProblems(s: ExportCheckInput): string[] {
  if (s.originCountry !== 'IN' || s.destCountry === 'IN') return [];
  // Bookings that do not say what kind of export they are (bulk import, old API clients) are checked at customs filing instead.
  if (!s.exportType && !s.csbForm) return [];
  const p: string[] = [];
  const form = s.csbForm ?? csbFor(s.exportType, s.docType, !!s.customer.iec);
  if (s.exportType === 'ECOMMERCE' && s.pieces !== 1) p.push('E-commerce exports go as one piece per AWB');
  if (s.docType === 'NDOX' && !s.items.length) p.push('Add the items (description, quantity, value) for a parcel export');
  if (form === 'CSB_V') {
    if (!s.customer.iec) p.push('CSB V needs the customer IEC');
    if (!s.customer.adCode) p.push('CSB V needs the customer AD code (bank)');
    if (!s.customer.gstin) p.push('CSB V needs the customer GSTIN');
    const lutOk = !!s.customer.lutNo && (!s.customer.lutValidTill || s.customer.lutValidTill.toISOString().slice(0, 10) >= s.today);
    if (!lutOk && !s.igstPaid) p.push(s.customer.lutNo ? 'Customer LUT has expired: renew it or mark IGST paid' : 'CSB V needs a valid LUT, or mark IGST paid');
    if (s.igstPaid && s.items.some((i) => !(Number(i.igstAmount) > 0))) p.push('IGST paid: enter the IGST amount on every item');
    if (s.items.some((i) => !i.hsCode || !/^\d{8}$/.test(i.hsCode))) p.push('CSB V needs an 8-digit HS code on every item');
  }
  return p;
}

/** Items total = declared value when the user left it empty. */
export const itemsTotal = (items: { quantity: number; unitValue: number }[]) => Math.round(items.reduce((t, i) => t + i.quantity * i.unitValue, 0) * 100) / 100;
