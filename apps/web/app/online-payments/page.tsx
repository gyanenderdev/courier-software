'use client';

import Link from 'next/link';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useApi } from '@/components/ui';
import { fmt } from '@/lib/api';

const LABEL: Record<string, string> = { CREATED: 'Not finished', PAID: 'Paid', FAILED: 'Failed' };

/** Office: wallet recharges customers paid online from the portal. */
export default function OnlinePayments() {
  const [status, setStatus] = useState('');
  const st = useApi<any>('/online-payments/status');
  const r = useApi<any[]>(`/online-payments${status ? `?status=${status}` : ''}`);
  const paid = (r.data ?? []).filter((x) => x.status === 'PAID').reduce((s, x) => s + Number(x.amount), 0);
  return (
    <Shell title="Online payments">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Online wallet payments</h1>
        <div className="spacer" />
        <label>Status<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="PAID">Paid</option><option value="FAILED">Failed</option><option value="CREATED">Not finished</option></select></label>
      </div>
      <ErrorBox error={r.error || st.error} />
      {st.data && (
        <div className={`notice ${st.data.enabled ? '' : 'warn'}`}>
          {!st.data.enabled ? 'Online payment is off: add the Razorpay keys on the server (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET).'
            : st.data.testMode ? 'Test mode: customers see a test payment screen and no real money moves. Add the Razorpay keys on the server to go live.'
              : 'Razorpay is live. Payments are added to the wallet as soon as they go through.'}
        </div>
      )}
      <div className="grid3" style={{ marginBottom: 16 }}>
        <div className="panel kpi wallet-bal"><span className="muted">Paid online (shown below)</span><b>₹ {fmt.money(paid)}</b></div>
        <div className="panel kpi"><span className="muted">Payments</span><b>{r.data?.length ?? 0}</b></div>
        <div className="panel kpi warn-top"><span className="muted">Failed / not finished</span><b>{(r.data ?? []).filter((x) => x.status !== 'PAID').length}</b></div>
      </div>
      <div className="panel">
        <table>
          <thead><tr><th>Started</th><th>Customer</th><th className="r">Amount</th><th>Status</th><th>Gateway</th><th>Order / payment id</th><th>Paid at</th><th>Note</th></tr></thead>
          <tbody>
            {r.data?.map((p) => (
              <tr key={p.id}>
                <td>{fmt.dateTime(p.createdAt)}</td>
                <td>{p.customer ? <Link href={`/wallet/${p.customerId}`}>{p.customer.code} · {p.customer.name}</Link> : ''}</td>
                <td className="r"><b>₹ {fmt.money(p.amount)}</b></td>
                <td><span className={`badge ${p.status}`}>{LABEL[p.status]}</span></td>
                <td>{p.gateway === 'test' ? 'Test' : 'Razorpay'}</td>
                <td style={{ fontSize: 12 }}>{p.orderId}{p.paymentId && <div className="muted">{p.paymentId}</div>}</td>
                <td>{p.paidAt ? fmt.dateTime(p.paidAt) : ''}</td>
                <td>{p.error ?? ''}</td>
              </tr>
            ))}
            {r.data && !r.data.length && <tr><td colSpan={8} className="muted">No online payments yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
