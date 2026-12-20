'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const blank = () => ({
  vendorId: '', companyId: '', billNo: '', billDate: new Date().toISOString().slice(0, 10), periodFrom: '', periodTo: '', taxableAmount: '', gstAmount: '0', notes: '',
  dueDate: '', mawbNo: '', grossWeight: '', goodsDescription: '', jobNo: '', subAgent: '', shipperName: '', flightNo: '', portOfDeparture: '', portOfArrival: '',
});
type Item = { mawb: string; description: string; weight: string; unitRate: string; gstType: string; taxPercent: string };
const blankItem = (): Item => ({ mawb: '', description: '', weight: '', unitRate: '', gstType: 'IGST', taxPercent: '18' });
const itemAmt = (i: Item) => Math.round((Number(i.weight) || 0) * (Number(i.unitRate) || 0) * 100) / 100;
const itemTax = (i: Item) => (i.gstType === 'NONE' ? 0 : Math.round(itemAmt(i) * (Number(i.taxPercent) || 0)) / 100);

export default function VendorBills() {
  const router = useRouter();
  const noFilter = { ref: '', q: '', vendorId: '', status: '', from: '', to: '' };
  const [flt, setFlt] = useState(noFilter);
  const [applied, setApplied] = useState(noFilter);
  const list = useApi<any[]>(`/purchase-bills?${new URLSearchParams(Object.entries(applied).filter(([, v]) => v))}`);
  const fs = (k: keyof typeof noFilter) => (e: { target: { value: string } }) => setFlt({ ...flt, [k]: e.target.value });
  const vendors = useApi<any[]>('/vendors');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const [f, setF] = useState(blank());
  const [csv, setCsv] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const setItem = (i: number, k: keyof Item, v: string) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const sf = (k: keyof ReturnType<typeof blank>) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const act = useAction();

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      ...f, periodFrom: f.periodFrom || undefined, periodTo: f.periodTo || undefined, notes: f.notes || undefined,
      taxableAmount: Number(f.taxableAmount || 0), gstAmount: Number(f.gstAmount || 0), linesCsv: csv.trim() || undefined,
      ...Object.fromEntries(['dueDate', 'mawbNo', 'goodsDescription', 'jobNo', 'subAgent', 'shipperName', 'flightNo', 'portOfDeparture', 'portOfArrival'].map((k) => [k, (f as any)[k] || undefined])),
      grossWeight: f.grossWeight ? Number(f.grossWeight) : undefined,
      items: items.filter((i) => i.description.trim()).map((i) => ({ mawb: i.mawb || undefined, description: i.description, weight: Number(i.weight || 0), unitRate: Number(i.unitRate || 0), gstType: i.gstType, taxPercent: Number(i.taxPercent || 0) })),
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
            <label>Due date<input type="date" value={f.dueDate} onChange={sf('dueDate')} /></label>
            {!items.length && <label>Taxable<input type="number" step="0.01" min="0" value={f.taxableAmount} onChange={(e) => setF({ ...f, taxableAmount: e.target.value })} required /></label>}
            {!items.length && <label>GST<input type="number" step="0.01" min="0" value={f.gstAmount} onChange={(e) => setF({ ...f, gstAmount: e.target.value })} /></label>}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <label>MAWB no.<input value={f.mawbNo} onChange={sf('mawbNo')} style={{ width: 130 }} /></label>
            <label>Flight no.<input value={f.flightNo} onChange={sf('flightNo')} style={{ width: 90 }} /></label>
            <label>Gross weight<input type="number" step="0.001" min="0" value={f.grossWeight} onChange={sf('grossWeight')} style={{ width: 100 }} /></label>
            <label>Port of departure<input value={f.portOfDeparture} onChange={sf('portOfDeparture')} style={{ width: 120 }} /></label>
            <label>Port of arrival<input value={f.portOfArrival} onChange={sf('portOfArrival')} style={{ width: 120 }} /></label>
            <label>Job no.<input value={f.jobNo} onChange={sf('jobNo')} style={{ width: 100 }} /></label>
            <label>Sub agent<input value={f.subAgent} onChange={sf('subAgent')} style={{ width: 130 }} /></label>
            <label>Shipper name<input value={f.shipperName} onChange={sf('shipperName')} style={{ width: 140 }} /></label>
            <label style={{ flex: 1, minWidth: 180 }}>Goods description<input value={f.goodsDescription} onChange={sf('goodsDescription')} /></label>
            <label style={{ flex: 1, minWidth: 180 }}>Remark<input value={f.notes} onChange={sf('notes')} /></label>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <b>Items</b><span className="muted">optional: when added, taxable and GST come from these rows</span>
            <div className="spacer" /><button type="button" onClick={() => setItems([...items, blankItem()])}>Add item</button>
          </div>
          {items.length > 0 && (
            <table style={{ marginTop: 6 }}>
              <thead><tr><th>Manifest MAWB</th><th>Description</th><th className="r">Weight</th><th className="r">Unit rate</th><th className="r">Rate</th><th>GST type</th><th className="r">Tax %</th><th className="r">IGST</th><th className="r">CGST</th><th className="r">SGST</th><th className="r">Total</th><th /></tr></thead>
              <tbody>
                {items.map((i, n) => {
                  const amt = itemAmt(i), tax = itemTax(i);
                  return (
                    <tr key={n}>
                      <td><input value={i.mawb} onChange={(e) => setItem(n, 'mawb', e.target.value)} style={{ width: 110 }} /></td>
                      <td><input value={i.description} onChange={(e) => setItem(n, 'description', e.target.value)} required style={{ width: 160 }} /></td>
                      <td className="r"><input type="number" step="0.001" value={i.weight} onChange={(e) => setItem(n, 'weight', e.target.value)} style={{ width: 80 }} /></td>
                      <td className="r"><input type="number" step="0.01" value={i.unitRate} onChange={(e) => setItem(n, 'unitRate', e.target.value)} style={{ width: 80 }} /></td>
                      <td className="r">{fmt.money(amt)}</td>
                      <td><select value={i.gstType} onChange={(e) => setItem(n, 'gstType', e.target.value)}><option value="IGST">IGST</option><option value="CGST_SGST">CGST + SGST</option><option value="NONE">No GST</option></select></td>
                      <td className="r"><input type="number" value={i.taxPercent} onChange={(e) => setItem(n, 'taxPercent', e.target.value)} style={{ width: 55 }} /></td>
                      <td className="r">{i.gstType === 'IGST' ? fmt.money(tax) : '–'}</td>
                      <td className="r">{i.gstType === 'CGST_SGST' ? fmt.money(tax / 2) : '–'}</td>
                      <td className="r">{i.gstType === 'CGST_SGST' ? fmt.money(tax / 2) : '–'}</td>
                      <td className="r">{fmt.money(amt + tax)}</td>
                      <td><button type="button" className="link" onClick={() => setItems(items.filter((_, j) => j !== n))}>Remove</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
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
        <form className="row" style={{ marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); setApplied(flt); }}>
          <label>AWB / forwarding / ref no.<input value={flt.ref} onChange={fs('ref')} style={{ width: 170 }} /></label>
          <label>Bill / MAWB / job no.<input value={flt.q} onChange={fs('q')} style={{ width: 140 }} /></label>
          <label>Vendor<select value={flt.vendorId} onChange={fs('vendorId')}><option value="">All</option>{vendors.data?.map((v) => <option key={v.id} value={v.id}>{v.code}</option>)}</select></label>
          <label>Status<select value={flt.status} onChange={fs('status')}><option value="">All</option><option value="ACTIVE">Active</option><option value="CANCELLED">Cancelled</option></select></label>
          <label>From<input type="date" value={flt.from} onChange={fs('from')} /></label>
          <label>To<input type="date" value={flt.to} onChange={fs('to')} /></label>
          <button className="primary">Search</button>
          <button type="button" onClick={() => { setFlt(noFilter); setApplied(noFilter); }}>Reset</button>
        </form>
        <table>
          <thead><tr><th>Bill no.</th><th>Vendor</th><th>Date</th><th>Period</th><th>MAWB</th><th>Ports</th><th>Job no.</th><th className="r">Lines</th><th className="r">Missing AWB</th><th className="r">Taxable</th><th className="r">Total</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.map((b) => (
              <tr key={b.id}>
                <td><Link href={`/purchase/${b.id}`}>{b.billNo}</Link></td><td>{b.vendor.name}</td><td>{fmt.date(b.billDate)}</td>
                <td>{b.periodFrom ? `${fmt.date(b.periodFrom)} – ${fmt.date(b.periodTo)}` : '–'}</td>
                <td>{b.mawbNo ?? ''}</td><td>{[b.portOfDeparture, b.portOfArrival].filter(Boolean).join(' → ')}</td><td>{b.jobNo ?? ''}</td><td className="r">{b._count.lines}</td><td className={`r${b.missingAwbs ? ' neg' : ''}`}>{b.missingAwbs || ''}</td>
                <td className="r">{fmt.money(b.taxableAmount)}</td><td className="r">{fmt.money(b.total)}</td><td><Badge value={b.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
