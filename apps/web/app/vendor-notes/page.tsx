'use client';

import EntryPage, { date, money } from '@/components/EntryPage';
import { useApi } from '@/components/ui';
import { can } from '@/lib/api';

/** ITD Accounts > Purchase Vendor Credit/Debit note. */
export default function VendorNotes() {
  const vendors = useApi<any[]>('/vendors');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  return (
    <EntryPage
      title="Vendor credit / debit notes" path="/vendor-notes" perm="purchase" hint="Debit note: we owe the vendor less. Credit note: we owe more."
      fields={[
        { key: 'kind', label: 'Type', type: 'select', required: true, default: 'DEBIT', options: [{ value: 'DEBIT', label: 'Debit note' }, { value: 'CREDIT', label: 'Credit note' }] },
        { key: 'vendorId', label: 'Vendor', type: 'select', required: true, options: (vendors.data ?? []).map((v) => ({ value: v.id, label: `${v.code} · ${v.name}` })) },
        { key: 'companyId', label: 'Company', type: 'select', required: true, options: (companies.data ?? []).map((c) => ({ value: c.id, label: c.code })) },
        { key: 'noteDate', label: 'Note date', type: 'date', required: true },
        { key: 'reason', label: 'Description', required: true },
        { key: 'taxableAmount', label: 'Taxable amount', type: 'number', required: true },
        { key: 'gstRate', label: 'Tax %', type: 'number', default: '18' },
        { key: 'taxType', label: 'Tax', type: 'select', default: 'IGST', options: [{ value: 'IGST', label: 'IGST' }, { value: 'CGST_SGST', label: 'CGST + SGST' }] },
      ]}
      cols={[
        { label: 'Note no.', value: (r) => r.noteNo }, { label: 'Type', value: (r) => (r.kind === 'DEBIT' ? 'Debit' : 'Credit') }, { label: 'Date', value: (r) => date(r.noteDate) },
        { label: 'Vendor', value: (r) => r.vendor?.code ?? '' }, { label: 'Description', value: (r) => r.reason },
        { label: 'Taxable', value: (r) => money(r.taxableAmount), num: true }, { label: 'Tax %', value: (r) => Number(r.gstRate), num: true },
        { label: 'CGST', value: (r) => money(r.cgst), num: true }, { label: 'SGST', value: (r) => money(r.sgst), num: true }, { label: 'IGST', value: (r) => money(r.igst), num: true },
        { label: 'Total', value: (r) => money(r.total), num: true },
      ]}
    />
  );
}
