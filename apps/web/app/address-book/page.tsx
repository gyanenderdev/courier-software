'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, openFile, upload } from '@/lib/api';

const KYC = ['GSTIN', 'AADHAAR', 'PAN', 'PASSPORT', 'VOTER_ID', 'EORI', 'OTHER'];
const blank = { kind: 'CONSIGNEE', code: '', name: '', company: '', phone: '', email: '', line1: '', line2: '', city: '', state: '', pincode: '', country: 'IN', taxId: '', kycType: '', kycNumber: '' };
type F = typeof blank;

/** Saved shippers and consignees of a customer, with KYC; the booking form suggests from here. */
export default function AddressBook() {
  const customers = useApi<{ items: { id: string; code: string; name: string }[] }>('/customers?pageSize=200');
  const [customerId, setCustomerId] = useState('');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const list = useApi<any[]>(customerId ? `/customers/${customerId}/address-book?${new URLSearchParams({ ...(kind ? { kind } : {}), ...(q ? { q } : {}) })}` : null);
  const act = useAction();
  const [f, setF] = useState<F>(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const set = (k: keyof F) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === '' && !['name', 'phone', 'line1', 'city', 'code', 'country', 'kind'].includes(k) ? (k.startsWith('kyc') ? null : undefined) : v]));
    const r = await act.run(() => (editId ? api(`/address-book/${editId}`, { method: 'PATCH', body }) : api(`/customers/${customerId}/address-book`, { body })));
    if (r) {
      setF(blank);
      setEditId(null);
      await list.reload();
    }
  }
  async function kycFile(id: string, file?: File) {
    if (file && (await act.run(() => upload(`/address-book/${id}/kyc-file`, file)))) await list.reload();
  }
  const input = (k: keyof F, label: string, req = false, max = 120) => <label>{label}<input required={req} maxLength={max} value={f[k]} onChange={set(k)} /></label>;

  return (
    <Shell title="Address book">
      <h1>Address book</h1>
      <div className="panel row">
        <label>Customer<select value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">Pick a customer</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <label>Type<select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Shippers and consignees</option><option value="SHIPPER">Shippers</option><option value="CONSIGNEE">Consignees</option></select></label>
        <label>Search<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="code, name, phone, city" /></label>
      </div>
      <ErrorBox error={act.error || list.error} />
      {customerId && can('awb:create') && (
        <form className="panel" onSubmit={save}>
          <h2>{editId ? `Edit ${f.code}` : 'New address'}</h2>
          <div className="grid4">
            <label>Type<select value={f.kind} onChange={set('kind')}><option value="SHIPPER">Shipper</option><option value="CONSIGNEE">Consignee</option></select></label>
            {input('code', 'Code', true, 20)}
            {input('name', 'Name', true)}
            {input('company', 'Company')}
            {input('phone', 'Phone', true, 30)}
            {input('email', 'Email')}
            {input('line1', 'Address line 1', true, 60)}
            {input('line2', 'Address line 2', false, 60)}
            {input('city', 'City', true, 80)}
            {input('state', 'State', false, 80)}
            {input('pincode', 'Pincode', false, 20)}
            {input('country', 'Country (2 letters)', true, 2)}
            {input('taxId', 'Tax ID', false, 40)}
            <label>KYC type<select value={f.kycType} onChange={set('kycType')}><option value="">None</option>{KYC.map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}</select></label>
            {input('kycNumber', 'KYC number', false, 40)}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <div className="spacer" />
            {editId && <button type="button" onClick={() => { setEditId(null); setF(blank); }}>Cancel</button>}
            <button className="primary" disabled={act.busy}>{editId ? 'Save' : 'Add address'}</button>
          </div>
        </form>
      )}
      {customerId && (
        <div className="panel">
          <table>
            <thead><tr><th>Type</th><th>Code</th><th>Name</th><th>Phone</th><th>City</th><th>Country</th><th>KYC</th><th className="r">Used</th><th /></tr></thead>
            <tbody>
              {(list.data ?? []).map((a) => (
                <tr key={a.id}>
                  <td>{a.kind === 'SHIPPER' ? 'Shipper' : 'Consignee'}</td><td><b>{a.code}</b></td><td>{a.name}{a.company ? <span className="muted"> · {a.company}</span> : ''}</td>
                  <td>{a.phone}</td><td>{a.city}</td><td>{a.country}</td>
                  <td>{a.kycType ? `${a.kycType.replace('_', ' ')} ${a.kycNumber}` : '–'}{a.kycFile && <> · <button className="link" onClick={() => act.run(() => openFile(`/address-book/${a.id}/kyc-file`))}>file</button></>}</td>
                  <td className="r">{a.useCount}</td>
                  <td>
                    {can('awb:update') && <button className="link" onClick={() => { setEditId(a.id); setF(Object.fromEntries(Object.keys(blank).map((k) => [k, a[k] ?? ''])) as F); window.scrollTo(0, 0); }}>Edit</button>}
                    {can('awb:update') && <label className="link" style={{ display: 'inline', marginLeft: 8, cursor: 'pointer' }}>KYC file<input type="file" accept=".pdf,.jpg,.jpeg" hidden onChange={(e) => kycFile(a.id, e.target.files?.[0])} /></label>}
                  </td>
                </tr>
              ))}
              {!list.data?.length && !list.loading && <tr><td colSpan={9} className="muted">No saved addresses. Tick "save to address book" on the booking form, or add one here.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
