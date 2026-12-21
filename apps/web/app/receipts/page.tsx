'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const MODES = ['NEFT', 'UPI', 'CHEQUE', 'CASH', 'CARD', 'OTHER'];
const blank = () => ({ customerId: '', receiptDate: new Date().toISOString().slice(0, 10), amount: '', tdsAmount: '0', deductionAmount: '0', roundOff: '0', gatewayType: '', chequeDate: '', against: '', mode: 'NEFT', reference: '', notes: '', bankAccountId: '' });

export default function Receipts() {
  const banks = useApi<any[]>(can('accounts:view') ? '/bank-accounts' : null);
  const list = useApi<any[]>('/receipts');
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const [f, setF] = useState(blank());
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<any[]>([]);
  const act = useAction();

  useEffect(() => {
    setAlloc({});
    if (!f.customerId) return setOpen([]);
    void api(`/accounts/customers/${f.customerId}/outstanding`).then((o) => setOpen(o.rows[0]?.invoices ?? [])).catch(() => setOpen([]));
  }, [f.customerId]);

  const gross = Number(f.amount || 0) + Number(f.tdsAmount || 0) + Number(f.deductionAmount || 0) + Number(f.roundOff || 0);
  const allocated = Object.values(alloc).reduce((s, v) => s + Number(v || 0), 0);

  // Fill invoices oldest first with what was received.
  function autoAllocate() {
    let left = gross;
    const next: Record<string, string> = {};
    for (const i of open) {
      if (left <= 0) break;
      const take = Math.min(left, Number(i.outstanding));
      if (take > 0) next[i.id] = take.toFixed(2);
      left -= take;
    }
    setAlloc(next);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const allocations = Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount: Number(amount) }));
    const r = await act.run(() => api('/receipts', { body: { ...f, amount: Number(f.amount), tdsAmount: Number(f.tdsAmount || 0), deductionAmount: Number(f.deductionAmount || 0), roundOff: Number(f.roundOff || 0), gatewayType: f.gatewayType || undefined, chequeDate: f.chequeDate || undefined, against: f.against || undefined, reference: f.reference || undefined, notes: f.notes || undefined, bankAccountId: f.bankAccountId || undefined, allocations } }));
    if (r) { setF(blank()); void list.reload(); }
  }

  async function cancel(id: string) {
    const reason = window.prompt('Reason for cancelling this receipt (e.g. cheque bounced)?');
    if (reason) { await act.run(() => api(`/receipts/${id}/cancel`, { body: { reason } })); void list.reload(); }
  }

  return (
    <Shell title="Receipts">
      <h1>Receipts</h1>
      {can('accounts:create') && (
        <form className="panel" onSubmit={save}>
          <h2>New receipt</h2>
          <div className="row">
            <label>Customer<select value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value })} required><option value="">Select…</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
            <label>Date<input type="date" value={f.receiptDate} onChange={(e) => setF({ ...f, receiptDate: e.target.value })} required /></label>
            <label>Amount received<input type="number" step="0.01" min="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></label>
            <label>TDS deducted<input type="number" step="0.01" min="0" value={f.tdsAmount} onChange={(e) => setF({ ...f, tdsAmount: e.target.value })} /></label>
            <label>Mode<select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></label>
            <label>Into account<select value={f.bankAccountId} onChange={(e) => setF({ ...f, bankAccountId: e.target.value })}><option value="">—</option>{banks.data?.filter((b: any) => b.active).map((b: any) => <option key={b.id} value={b.id}>{b.companyCode} · {b.name} {b.accountNo}</option>)}</select></label>
            <label>UTR / cheque no.<input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
            <label>Cheque date<input type="date" value={f.chequeDate} onChange={(e) => setF({ ...f, chequeDate: e.target.value })} /></label>
            <label>Other deduction<input type="number" step="0.01" min="0" value={f.deductionAmount} onChange={(e) => setF({ ...f, deductionAmount: e.target.value })} /></label>
            <label>Round off<input type="number" step="0.01" min="-100" max="100" value={f.roundOff} onChange={(e) => setF({ ...f, roundOff: e.target.value })} /></label>
            <label>Gateway<select value={f.gatewayType} onChange={(e) => setF({ ...f, gatewayType: e.target.value })}><option value="">—</option>{['RAZORPAY', 'PAYU', 'CCAVENUE', 'PAYTM', 'PHONEPE', 'OTHER'].map((g) => <option key={g}>{g}</option>)}</select></label>
            <label>Include it<select value={f.against} onChange={(e) => setF({ ...f, against: e.target.value })}>
              <option value="">Against invoices below</option><option value="OPENING_BALANCE">Against opening balance</option><option value="DEBIT_NOTE">Against debit note</option>
              <option value="UNBILLED">Against unbilled AWBs</option><option value="FUTURE_INVOICES">In future invoices</option><option value="FUTURE_DEBIT_NOTE">In future debit note</option>
            </select></label>
            <label>Notes<input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
          </div>
          {open.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="row" style={{ alignItems: 'center' }}>
                <b>Adjust against invoices</b><span className="muted">Allocated ₹ {fmt.money(allocated)} of ₹ {fmt.money(gross)} · rest stays on account</span>
                <div className="spacer" /><button type="button" onClick={autoAllocate} disabled={!gross}>Auto (oldest first)</button>
              </div>
              <table>
                <thead><tr><th>Invoice</th><th>Date</th><th className="r">Outstanding</th><th className="r" style={{ width: 160 }}>Adjust</th></tr></thead>
                <tbody>{open.map((i) => <tr key={i.id}><td>{i.invoiceNo}</td><td>{fmt.date(i.invoiceDate)}</td><td className="r">{fmt.money(i.outstanding)}</td><td className="r"><input type="number" step="0.01" min="0" max={Number(i.outstanding)} value={alloc[i.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })} style={{ width: 140, textAlign: 'right' }} /></td></tr>)}</tbody>
              </table>
            </div>
          )}
          <ErrorBox error={act.error} />
          <div className="row" style={{ marginTop: 12 }}><button className="primary" disabled={act.busy || allocated > gross + 0.001}>Save receipt</button></div>
        </form>
      )}
      <div className="panel">
        <ErrorBox error={list.error} />
        <table>
          <thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Mode</th><th>Reference</th><th className="r">Amount</th><th className="r">TDS</th><th className="r">Deduction</th><th className="r">Round off</th><th className="r">Total paid</th><th>Against</th><th className="r">Invoices</th><th>Status</th><th /></tr></thead>
          <tbody>
            {list.data?.map((r) => (
              <tr key={r.id}>
                <td>{r.receiptNo}</td><td>{fmt.date(r.receiptDate)}</td><td><Link href={`/accounts/ledger/${r.customerId}`}>{r.customer.name}</Link></td><td>{r.mode}</td><td>{r.reference}</td>
                <td className="r">{fmt.money(r.amount)}</td><td className="r">{fmt.money(r.tdsAmount)}</td><td className="r">{fmt.money(r.deductionAmount)}</td><td className="r">{fmt.money(r.roundOff)}</td>
                <td className="r">{fmt.money(Number(r.amount) + Number(r.tdsAmount) + Number(r.deductionAmount ?? 0) + Number(r.roundOff ?? 0))}</td><td>{r.against ? r.against.replace(/_/g, ' ').toLowerCase() : ''}</td><td className="r">{r._count.allocations}</td><td><Badge value={r.status} /></td>
                <td>{can('accounts:delete') && r.status === 'ACTIVE' && <button className="link" onClick={() => cancel(r.id)}>Cancel</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
