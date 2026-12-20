export const FORM_LABEL: Record<string, string> = {
  CSB_III: 'CSB-III · export documents',
  CSB_IV: 'CSB-IV · export gifts / samples',
  CSB_V: 'CSB-V · export commercial',
  CBE_XI: 'CBE-XI · import documents',
  CBE_XII: 'CBE-XII · import gifts / samples',
  CBE_XIII: 'CBE-XIII · import dutiable',
};
export const EXPORT_FORMS = ['CSB_III', 'CSB_IV', 'CSB_V'];
export const IMPORT_FORMS = ['CBE_XI', 'CBE_XII', 'CBE_XIII'];
export const shortForm = (f?: string | null) => (f ? f.replace('_', '-') : '');
export const KYC_TYPES = ['AADHAAR', 'PAN', 'PASSPORT', 'VOTER_ID', 'DRIVING_LICENCE', 'GSTIN', 'IEC', 'OTHER'];
export const TAX_LABEL: Record<string, string> = { LUT: 'Under LUT (no IGST)', IGST_PAID: 'IGST paid', NOT_APPLICABLE: 'Not applicable' };
export const TABS = [
  { key: 'pending', label: 'To fill' },
  { key: 'ready', label: 'Ready to file' },
  { key: 'filed', label: 'Filed' },
  { key: 'held', label: 'On hold' },
  { key: 'cleared', label: 'Cleared' },
] as const;
