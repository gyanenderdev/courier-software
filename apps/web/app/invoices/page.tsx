'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function Invoices() {
  const router = useRouter();
  const list = useApi<any[]>('/invoices');
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const [f, setF] = useState({ customerId: '', from: monthStart, to: new Date().toISOString().slice(0, 10), seriesId: '' });
  const [preview, setPreview] = useState<any>(null);
  const act = useAction();
  const lockAct = useAction();
  const [lockMsg, setLockMsg] = useState('');
  async function lockAll() {
    if (!window.confirm('Lock every open invoice? Their AWBs can then only be edited after unlocking the invoice.')) return;
    const r = await lockAct.run(() => api<{ locked: number }>('/invoices/lock-all', { body: {} }));
    if (r) { setLockMsg(`${r.locked} invoice(s) locked`); void list.reload(); }
  }
  const customer = customers.data?.items.find((c) => c.id === f.customerId);
  const series = companies.data?.find((c) => c.id === customer?.billingCompanyId)?.series ?? [];

  async function doPreview(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api('/invoices/preview', { body: { customerId: f.customerId, from: f.from, to: f.to } }));
    if (r) {
      setPreview(r);
      if (!f.seriesId && series[0]) setF({ ...f, seriesId: series[0].id });
    }
  }

  async function create() {
    const r = await act.run(() => api('/invoices', { body: f }));
    if (r) router.push(`/invoices/${r.id}`);
  }

  return (
    <Shell title="Invoices">
      <h1>Invoices</h1>
      {can('invoice:create') && (
        <div className="panel">
          <h2>New invoice</h2>
          <form className="row" onSubmit={doPreview}>
            <label>Customer<select value={f.customerId} onChange={(e) => { setF({ ...f, customerId: e.target.value, seriesId: '' }); setPreview(null); }} required><option value="">Select…</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
            <label>From<input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} required /></label>
            <label>To<input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} required /></label>
            <button disabled={act.busy}>Show unbilled AWBs</button>
          </form>
          <ErrorBox error={act.error} />
          {preview && (
            <div style={{ marginTop: 12 }}>
              <p>{preview.shipments.length} unbilled AWBs · billing from <b>{preview.company.name}</b> ({preview.company.state}) to {preview.customer.name} ({preview.customer.state ?? 'state not set'})</p>
              <table>
                <thead><tr><th>AWB</th><th>Date</th><th>Service</th><th>Dest.</th><th className="r">Chg Wt</th><th className="r">Freight</th><th className="r">FSC</th><th className="r">Other</th><th className="r">Taxable</th></tr></thead>
                <tbody>{preview.shipments.map((s: any) => <tr key={s.id}><td>{s.awbNo}</td><td>{fmt.date(s.bookingDate)}</td><td>{s.service.code}</td><td>{s.destCountry}</td><td className="r">{Number(s.chargeableWeight)}</td><td className="r">{fmt.money(s.freight)}</td><td className="r">{fmt.money(s.fuelSurcharge)}</td><td className="r">{fmt.money(s.otherCharges)}</td><td className="r">{fmt.money(s.taxableAmount)}</td></tr>)}</tbody>
              </table>
              <div className="row" style={{ marginTop: 12 }}>
                <span>Taxable ₹ {fmt.money(preview.taxableAmount)} · {Number(preview.igst) > 0 ? `IGST ₹ ${fmt.money(preview.igst)}` : `CGST ₹ ${fmt.money(preview.cgst)} + SGST ₹ ${fmt.money(preview.sgst)}`} · <b>Total ₹ {fmt.money(preview.total)}</b></span>
                <div className="spacer" />
                <label>Invoice series<select value={f.seriesId} onChange={(e) => setF({ ...f, seriesId: e.target.value })}>{series.map((s: any) => <option key={s.id} value={s.id}>{s.prefix}{String(s.nextNo).padStart(s.width, '0')}</option>)}</select></label>
                <button className="primary" disabled={act.busy || !preview.shipments.length || !f.seriesId} onClick={create}>Create invoice</button>
              </div>
            </div>
          )}
        </div>
      )}
      <div className="panel">
        <ErrorBox error={list.error} />
        <ErrorBox error={lockAct.error} />
        {can('invoice:update') && (
          <div className="row" style={{ marginBottom: 8 }}>
            <span className="muted">{lockMsg}</span>
            <div className="spacer" />
            <button disabled={lockAct.busy} onClick={lockAll}>Lock all invoices</button>
          </div>
        )}
        <table>
          <thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Period</th><th className="r">AWBs</th><th className="r">Taxable</th><th className="r">Total</th><th>Status</th><th>Lock</th></tr></thead>
          <tbody>
            {list.data?.map((i) => (
              <tr key={i.id}>
                <td><Link href={`/invoices/${i.id}`}>{i.invoiceNo}</Link></td><td>{fmt.date(i.invoiceDate)}</td><td>{i.customer.name}</td>
                <td>{fmt.date(i.periodFrom)} – {fmt.date(i.periodTo)}</td><td className="r">{i._count.shipments}</td>
                <td className="r">{fmt.money(i.taxableAmount)}</td><td className="r">{fmt.money(i.total)}</td><td><Badge value={i.status} /></td>
                <td>{i.status !== 'CANCELLED' && <span className={i.locked ? 'lock-tag' : 'lock-tag open'}>{i.locked ? 'Locked' : 'Open'}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
