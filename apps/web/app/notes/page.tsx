'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const blank = () => ({ kind: 'CREDIT', customerId: '', invoiceId: '', noteDate: new Date().toISOString().slice(0, 10), taxableAmount: '', reason: '', category: '', awbNo: '' });

export default function Notes() {
  const list = useApi<any[]>('/notes');
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const [f, setF] = useState(blank());
  const reasons = useApi<any[]>('/masters/note-reason/options');
  const [invoices, setInvoices] = useState<any[]>([]);
  const act = useAction();

  useEffect(() => {
    if (!f.customerId) return setInvoices([]);
    void api<any[]>(`/invoices?customerId=${f.customerId}&status=FINAL`).then(setInvoices).catch(() => setInvoices([]));
  }, [f.customerId]);

  const gst = Number(f.taxableAmount || 0) * 0.18;

  async function save(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api('/notes', { body: { ...f, invoiceId: f.invoiceId || undefined, taxableAmount: Number(f.taxableAmount), category: f.category || undefined, awbNo: f.awbNo.trim() || undefined } }));
    if (r) { setF(blank()); void list.reload(); }
  }
  async function cancel(id: string) {
    const reason = window.prompt('Reason for cancelling this note?');
    if (reason) { await act.run(() => api(`/notes/${id}/cancel`, { body: { reason } })); void list.reload(); }
  }

  return (
    <Shell title="Credit / debit notes">
      <h1>Credit / debit notes</h1>
      {can('accounts:create') && (
        <form className="panel" onSubmit={save}>
          <h2>New note</h2>
          <div className="row">
            <label>Type<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="CREDIT">Credit note (reduce amount)</option><option value="DEBIT">Debit note (extra charge)</option></select></label>
            <label>Customer<select value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value, invoiceId: '' })} required><option value="">Select…</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
            <label>Against invoice<select value={f.invoiceId} onChange={(e) => setF({ ...f, invoiceId: e.target.value })}><option value="">— none —</option>{invoices.map((i) => <option key={i.id} value={i.id}>{i.invoiceNo} · ₹ {fmt.money(i.total)}</option>)}</select></label>
            <label>Against AWB<input value={f.awbNo} onChange={(e) => setF({ ...f, awbNo: e.target.value.toUpperCase() })} placeholder="AWB / forwarding no." style={{ width: 150 }} /></label>
            <label>Category<select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value, reason: f.reason || e.target.value })}><option value="">—</option>{(reasons.data ?? []).map((r: any) => <option key={r.id} value={r.name}>{r.name}</option>)}</select></label>
            <label>Date<input type="date" value={f.noteDate} onChange={(e) => setF({ ...f, noteDate: e.target.value })} required /></label>
            <label>Taxable amount<input type="number" step="0.01" min="0.01" value={f.taxableAmount} onChange={(e) => setF({ ...f, taxableAmount: e.target.value })} required /></label>
            <label style={{ flex: 1, minWidth: 220 }}>Reason<input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} required minLength={3} placeholder="e.g. weight correction on CC00000012" /></label>
          </div>
          <p className="muted">GST is added on top (about ₹ {fmt.money(gst)} at 18%); against an invoice it follows that invoice&apos;s CGST/SGST or IGST.</p>
          <ErrorBox error={act.error} />
          <button className="primary" disabled={act.busy}>Save note</button>
        </form>
      )}
      <div className="panel">
        <ErrorBox error={list.error} />
        <table>
          <thead><tr><th>Note</th><th>Type</th><th>Date</th><th>Customer</th><th>Note type</th><th>Invoice / AWB</th><th>Category</th><th>Reason</th><th className="r">Taxable</th><th className="r">GST</th><th className="r">Total</th><th>Status</th><th /></tr></thead>
          <tbody>
            {list.data?.map((n) => (
              <tr key={n.id}>
                <td>{n.noteNo}</td><td><Badge value={n.kind === 'CREDIT' ? 'CREDIT_NOTE' : 'DEBIT_NOTE'} /></td><td>{fmt.date(n.noteDate)}</td>
                <td><Link href={`/accounts/ledger/${n.customerId}`}>{n.customer.name}</Link></td><td>{n.invoiceId ? 'Against invoice' : n.awbNo ? 'Against AWB' : 'General'}</td><td>{n.invoice?.invoiceNo ?? n.awbNo ?? '–'}</td><td>{n.category ?? ''}</td><td>{n.reason}</td>
                <td className="r">{fmt.money(n.taxableAmount)}</td><td className="r">{fmt.money(Number(n.cgst) + Number(n.sgst) + Number(n.igst))}</td><td className="r">{fmt.money(n.total)}</td>
                <td><Badge value={n.status} /></td>
                <td>{can('accounts:delete') && n.status === 'ACTIVE' && <button className="link" onClick={() => cancel(n.id)}>Cancel</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
