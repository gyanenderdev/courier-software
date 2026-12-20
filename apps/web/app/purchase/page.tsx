'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const blank = () => ({ vendorId: '', companyId: '', billNo: '', billDate: new Date().toISOString().slice(0, 10), periodFrom: '', periodTo: '', taxableAmount: '', gstAmount: '0', notes: '' });

export default function VendorBills() {
  const router = useRouter();
  const list = useApi<any[]>('/purchase-bills');
  const vendors = useApi<any[]>('/vendors');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const [f, setF] = useState(blank());
  const [csv, setCsv] = useState('');
  const act = useAction();

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      ...f, periodFrom: f.periodFrom || undefined, periodTo: f.periodTo || undefined, notes: f.notes || undefined,
      taxableAmount: Number(f.taxableAmount), gstAmount: Number(f.gstAmount || 0), linesCsv: csv.trim() || undefined,
    };
    const r = await act.run(() => api('/purchase-bills', { body }));
    if (r) router.push(`/purchase/${r.id}`);
  }

  return (
    <Shell title="Vendor bills">
      <h1>Vendor bills</h1>
      {can('purchase:create') && (
        <form className="panel" onSubmit={save}>
          <h2>Enter a vendor bill</h2>
          <div className="row">
            <label>Vendor<select value={f.vendorId} onChange={(e) => setF({ ...f, vendorId: e.target.value })} required><option value="">Select…</option>{vendors.data?.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}</select></label>
            <label>Our company<select value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })} required><option value="">Select…</option>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>Vendor bill no.<input value={f.billNo} onChange={(e) => setF({ ...f, billNo: e.target.value })} required /></label>
            <label>Bill date<input type="date" value={f.billDate} onChange={(e) => setF({ ...f, billDate: e.target.value })} required /></label>
            <label>Period from<input type="date" value={f.periodFrom} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} /></label>
            <label>Period to<input type="date" value={f.periodTo} onChange={(e) => setF({ ...f, periodTo: e.target.value })} /></label>
            <label>Taxable<input type="number" step="0.01" min="0" value={f.taxableAmount} onChange={(e) => setF({ ...f, taxableAmount: e.target.value })} required /></label>
            <label>GST<input type="number" step="0.01" min="0" value={f.gstAmount} onChange={(e) => setF({ ...f, gstAmount: e.target.value })} /></label>
          </div>
          <label style={{ marginTop: 12 }}>
            AWB-wise lines for reconciliation (optional). Paste CSV with columns awb, weight, amount, or pick the vendor&apos;s file.
            <textarea rows={5} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'awb,weight,amount\nCC00000012,2.5,1850\n7781401232121,1,950'} style={{ fontFamily: 'monospace' }} />
          </label>
          <input type="file" accept=".csv,text/csv" onChange={async (e) => { const file = e.target.files?.[0]; if (file) setCsv(await file.text()); }} />
          <ErrorBox error={act.error} />
          <div className="row" style={{ marginTop: 12 }}><button className="primary" disabled={act.busy}>Save and reconcile</button></div>
        </form>
      )}
      <div className="panel">
        <ErrorBox error={list.error} />
        <table>
          <thead><tr><th>Bill no.</th><th>Vendor</th><th>Date</th><th>Period</th><th className="r">Lines</th><th className="r">Taxable</th><th className="r">Total</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.map((b) => (
              <tr key={b.id}>
                <td><Link href={`/purchase/${b.id}`}>{b.billNo}</Link></td><td>{b.vendor.name}</td><td>{fmt.date(b.billDate)}</td>
                <td>{b.periodFrom ? `${fmt.date(b.periodFrom)} – ${fmt.date(b.periodTo)}` : '–'}</td><td className="r">{b._count.lines}</td>
                <td className="r">{fmt.money(b.taxableAmount)}</td><td className="r">{fmt.money(b.total)}</td><td><Badge value={b.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
