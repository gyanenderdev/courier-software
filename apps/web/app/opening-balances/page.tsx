'use client';

import { useState } from 'react';
import EntryPage, { date, money } from '@/components/EntryPage';
import { useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

/** ITD Accounts > Opening Balance (customer and vendor), with CSV import for the move from ITD. */
export default function OpeningBalances() {
  const [party, setParty] = useState<'CUSTOMER' | 'VENDOR'>('CUSTOMER');
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const vendors = useApi<any[]>('/vendors');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const act = useAction();
  const [res, setRes] = useState<any>(null);
  const parties = party === 'CUSTOMER' ? (customers.data?.items ?? []) : (vendors.data ?? []);

  async function importCsv(file: File) {
    const csv = await file.text();
    const r = await act.run(() => api('/opening-balances/import', { body: { csv } }));
    if (r) setRes(r);
  }

  return (
    <EntryPage
      key={party}
      title={party === 'CUSTOMER' ? 'Customer opening balance' : 'Vendor opening balance'}
      path="/opening-balances" listPath={`/opening-balances?party=${party}`} perm="accounts"
      hint={party === 'CUSTOMER' ? 'Positive = customer owes us.' : 'Positive = we owe the vendor.'}
      extra={
        <div className="panel row">
          <select value={party} onChange={(e) => setParty(e.target.value as any)}><option value="CUSTOMER">Customers</option><option value="VENDOR">Vendors</option></select>
          <div className="spacer" />
          <span className="muted">CSV: party, code, amount, date, company, notes</span>
          {can('accounts:import') && <label className="button">Import<input type="file" accept=".csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importCsv(f); }} /></label>}
          {res && <span>{res.saved} of {res.rows} saved{res.errors.length ? `; row ${res.errors[0].row}: ${res.errors[0].error}` : ''}</span>}
          {act.error && <span className="neg">{act.error}</span>}
        </div>
      }
      toBody={(f) => ({ party, companyId: f.companyId, amount: Number(f.amount), asOf: f.asOf, notes: f.notes || undefined, [party === 'CUSTOMER' ? 'customerId' : 'vendorId']: f.partyId })}
      fields={[
        { key: 'partyId', label: party === 'CUSTOMER' ? 'Customer' : 'Vendor', type: 'select', required: true, options: parties.map((p: any) => ({ value: p.id, label: `${p.code} · ${p.name}` })) },
        { key: 'companyId', label: 'Company', type: 'select', required: true, options: (companies.data ?? []).map((c) => ({ value: c.id, label: c.code })) },
        { key: 'amount', label: 'Amount', type: 'number', required: true },
        { key: 'asOf', label: 'Opening amount date', type: 'date', required: true },
        { key: 'notes', label: 'Particulars' },
      ]}
      cols={[
        { label: 'Code', value: (r) => r.party_?.code ?? '' }, { label: 'Name', value: (r) => r.party_?.name ?? '' },
        { label: 'Amount', value: (r) => money(r.amount), num: true }, { label: 'Opening amount date', value: (r) => date(r.asOf) },
        { label: 'Aging days', value: (r) => r.agingDays, num: true }, { label: 'Particulars', value: (r) => r.notes ?? '' }, { label: 'Created', value: (r) => date(r.createdAt) },
      ]}
    />
  );
}
