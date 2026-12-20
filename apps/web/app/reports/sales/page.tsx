'use client';

import Link from 'next/link';
import { useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

const AMTS = ['taxableAmount', 'cgst', 'sgst', 'igst', 'total'] as const;

export default function Sales() {
  const [f, setF] = useState({ from: monthStart(), to: istToday(), customerId: '' });
  const query = qs(f);
  const r = useApi<any>(`/reports/sales?${query}`);
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const act = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const d = r.data;
  const totalRow = (label: string, t: any, cls = '') => (
    <tr className={cls}><td colSpan={4}>{label}</td>{AMTS.map((k) => <td key={k} className="r">{fmt.money(t[k])}</td>)}</tr>
  );
  return (
    <Shell title="Sales register">
      <h1>Reports</h1>
      <ReportTabs />
      <div className="panel row">
        <label>From<input type="date" value={f.from} onChange={set('from')} /></label>
        <label>To<input type="date" value={f.to} onChange={set('to')} /></label>
        <label>Customer<select value={f.customerId} onChange={set('customerId')}><option value="">All</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <div className="spacer" />
        {can('reports:export') && <button onClick={() => act.run(() => openFile(`/reports/sales.csv?${query}`, `sales-register-${f.from}-${f.to}.csv`))}>Export CSV (for GST)</button>}
      </div>
      <ErrorBox error={r.error || act.error} />
      {d && (
        <>
          <div className="grid4" style={{ marginBottom: 16 }}>
            <div className="panel kpi"><span className="muted">Invoiced (taxable)</span><b>₹ {fmt.money(d.totals.invoices.taxableAmount)}</b></div>
            <div className="panel kpi"><span className="muted">Credit notes</span><b className={Number(d.totals.creditNotes.taxableAmount) ? 'neg' : ''}>₹ {fmt.money(d.totals.creditNotes.taxableAmount)}</b></div>
            <div className="panel kpi"><span className="muted">Net taxable</span><b>₹ {fmt.money(d.totals.net.taxableAmount)}</b></div>
            <div className="panel kpi"><span className="muted">Net GST</span><b>₹ {fmt.money(Number(d.totals.net.cgst) + Number(d.totals.net.sgst) + Number(d.totals.net.igst))}</b></div>
          </div>
          <div className="panel">
            <table>
              <thead><tr><th>Date</th><th>Number</th><th>Customer</th><th>GSTIN</th><th className="r">Taxable</th><th className="r">CGST</th><th className="r">SGST</th><th className="r">IGST</th><th className="r">Total</th></tr></thead>
              <tbody>
                {d.invoices.map((i: any) => (
                  <tr key={i.id}><td>{fmt.date(i.invoiceDate)}</td><td><Link href={`/invoices/${i.id}`}>{i.invoiceNo}</Link></td><td>{i.customer.code} · {i.customer.name}</td><td>{i.customer.gstin}</td>{AMTS.map((k) => <td key={k} className="r">{fmt.money(i[k])}</td>)}</tr>
                ))}
                {d.notes.map((n: any) => (
                  <tr key={n.id}>
                    <td>{fmt.date(n.noteDate)}</td><td>{n.noteNo} <span className="badge">{n.kind === 'CREDIT' ? 'CREDIT NOTE' : 'DEBIT NOTE'}</span></td><td>{n.customer.code} · {n.customer.name}</td><td>{n.customer.gstin}</td>
                    {AMTS.map((k) => <td key={k} className={`r ${n.kind === 'CREDIT' ? 'neg' : ''}`}>{n.kind === 'CREDIT' ? '−' : ''}{fmt.money(n[k])}</td>)}
                  </tr>
                ))}
                {!d.invoices.length && !d.notes.length && <tr><td colSpan={9} className="muted">No invoices or notes in this period.</td></tr>}
                {totalRow('Net (invoices + debit notes − credit notes)', d.totals.net, 'total')}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Shell>
  );
}
