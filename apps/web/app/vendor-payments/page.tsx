'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const MODES = ['NEFT', 'UPI', 'CHEQUE', 'CASH', 'CARD', 'OTHER'];
const blank = () => ({ vendorId: '', companyId: '', paymentDate: new Date().toISOString().slice(0, 10), amount: '', tdsAmount: '0', mode: 'NEFT', reference: '', notes: '', bankAccountId: '' });

export default function VendorPayments() {
  const banks = useApi<any[]>(can('accounts:view') ? '/bank-accounts' : null);
  const list = useApi<any[]>('/vendor-payments');
  const vendors = useApi<any[]>('/vendors');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const [f, setF] = useState(blank());
  const [vendorId, setVendorId] = useState(() => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('vendor') ?? ''));
  const ledger = useApi<any>(vendorId ? `/vendors/${vendorId}/ledger` : null);
  const act = useAction();

  async function save(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api('/vendor-payments', { body: { ...f, amount: Number(f.amount), tdsAmount: Number(f.tdsAmount || 0), reference: f.reference || undefined, notes: f.notes || undefined, bankAccountId: f.bankAccountId || undefined } }));
    if (r) { setF(blank()); void list.reload(); void ledger.reload(); }
  }
  async function cancel(id: string) {
    const reason = window.prompt('Reason for cancelling this payment?');
    if (reason) { await act.run(() => api(`/vendor-payments/${id}/cancel`, { body: { reason } })); void list.reload(); void ledger.reload(); }
  }

  return (
    <Shell title="Vendor payments">
      <h1>Vendor payments</h1>
      {can('purchase:create') && (
        <form className="panel" onSubmit={save}>
          <h2>Record a payment</h2>
          <div className="row">
            <label>Vendor<select value={f.vendorId} onChange={(e) => { setF({ ...f, vendorId: e.target.value }); setVendorId(e.target.value); }} required><option value="">Select…</option>{vendors.data?.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}</select></label>
            <label>Paid from<select value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })} required><option value="">Select…</option>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>Date<input type="date" value={f.paymentDate} onChange={(e) => setF({ ...f, paymentDate: e.target.value })} required /></label>
            <label>Amount paid<input type="number" step="0.01" min="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></label>
            <label>TDS deducted<input type="number" step="0.01" min="0" value={f.tdsAmount} onChange={(e) => setF({ ...f, tdsAmount: e.target.value })} /></label>
            <label>Mode<select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></label>
            <label>From account<select value={f.bankAccountId} onChange={(e) => setF({ ...f, bankAccountId: e.target.value })}><option value="">—</option>{banks.data?.filter((b: any) => b.active).map((b: any) => <option key={b.id} value={b.id}>{b.companyCode} · {b.name} {b.accountNo}</option>)}</select></label>
            <label>UTR / cheque no.<input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
          </div>
          <ErrorBox error={act.error} />
          <div className="row" style={{ marginTop: 12 }}><button className="primary" disabled={act.busy}>Save payment</button></div>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Vendor statement</h2><div className="spacer" />
          <label>Vendor<select value={vendorId} onChange={(e) => setVendorId(e.target.value)}><option value="">Select…</option>{vendors.data?.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}</select></label>
        </div>
        {ledger.data && (
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Narration</th><th className="r">Paid</th><th className="r">Billed</th><th className="r">Balance</th></tr></thead>
            <tbody>{ledger.data.rows.map((r: any) => <tr key={r.type + r.id}><td>{fmt.date(r.date)}</td><td><Badge value={r.type} /></td><td>{r.ref}</td><td>{r.narration}</td><td className="r">{Number(r.debit) ? fmt.money(r.debit) : ''}</td><td className="r">{Number(r.credit) ? fmt.money(r.credit) : ''}</td><td className="r">{fmt.money(r.balance)}</td></tr>)}</tbody>
            <tfoot><tr><td colSpan={6}>We owe {ledger.data.vendor.name}</td><td className="r">₹ {fmt.money(ledger.data.payable)}</td></tr></tfoot>
          </table>
        )}
      </div>
      <div className="panel">
        <ErrorBox error={list.error} />
        <table>
          <thead><tr><th>Payment</th><th>Date</th><th>Vendor</th><th>Mode</th><th>Reference</th><th className="r">Amount</th><th className="r">TDS</th><th>Status</th><th /></tr></thead>
          <tbody>
            {list.data?.map((p) => (
              <tr key={p.id}>
                <td>{p.paymentNo}</td><td>{fmt.date(p.paymentDate)}</td><td>{p.vendor.name}</td><td>{p.mode}</td><td>{p.reference}</td>
                <td className="r">{fmt.money(p.amount)}</td><td className="r">{fmt.money(p.tdsAmount)}</td><td><Badge value={p.status} /></td>
                <td>{can('purchase:delete') && p.status === 'ACTIVE' && <button className="link" onClick={() => cancel(p.id)}>Cancel</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
