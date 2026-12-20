'use client';

import { Fragment, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';
import { istToday, qs } from '@/lib/reports';

const KIND: Record<string, string> = { TOPAY: 'To-pay', PICKUP: 'Pickup', OTHER: 'Other' };
const time = (d: string) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const rs = (v: unknown) => `₹ ${fmt.money(v as any)}`;

/** Office: cash the field staff collected, what they handed over, and counting it in. */
export default function FieldCashReport() {
  const [f, setF] = useState({ date: istToday(), to: istToday() });
  const r = useApi<any>(`/field/cash-report?${qs(f)}`);
  const [open, setOpen] = useState<string | null>(null);
  const staff = useApi<any>(open ? `/field/cash-report/${open}/day?date=${f.to}` : null);
  const [count, setCount] = useState<{ id: string; amount: string; remarks: string } | null>(null);
  const act = useAction();
  const d = r.data;

  const receive = () => act.run(async () => {
    if (!count) return;
    await api(`/field/handovers/${count.id}/receive`, { body: { receivedAmt: Number(count.amount), remarks: count.remarks || undefined } });
    setCount(null);
    await r.reload();
  });
  const short = count ? Number(count.amount) < Number(d?.pending.find((p: any) => p.id === count.id)?.amount ?? 0) : false;

  return (
    <Shell title="Field cash">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Field cash &amp; day report</h1>
        <div className="spacer" />
        <label>From<input type="date" value={f.date} max={istToday()} onChange={(e) => setF({ date: e.target.value, to: e.target.value > f.to ? e.target.value : f.to })} /></label>
        <label>To<input type="date" value={f.to} max={istToday()} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        {can('accounts:export') && <button onClick={() => act.run(() => openFile(`/field/cash-report.csv?${qs(f)}`, `field-cash-${f.date}.csv`))}>Download CSV</button>}
      </div>
      <ErrorBox error={r.error || act.error} />
      {d && (
        <>
          <div className="grid4" style={{ marginBottom: 16 }}>
            <div className="panel kpi"><span className="muted">Cash collected</span><b>{rs(d.totals.cash)}</b></div>
            <div className="panel kpi"><span className="muted">UPI</span><b>{rs(d.totals.upi)}</b></div>
            <div className="panel kpi"><span className="muted">Received in office</span><b>{rs(d.totals.received)}</b>{Number(d.totals.short) > 0 && <span className="neg">Short {rs(d.totals.short)}</span>}</div>
            <div className="panel kpi warn-top"><span className="muted">Still with staff (now)</span><b>{rs(d.totals.inHand)}</b></div>
          </div>

          {d.pending.length > 0 && (
            <div className="panel" style={{ marginBottom: 16 }}>
              <h2>Hand-overs to count ({d.pending.length})</h2>
              <table>
                <thead><tr><th>No.</th><th>Staff</th><th>Given at</th><th className="num">Amount</th><th>Note</th><th /></tr></thead>
                <tbody>
                  {d.pending.map((h: any) => (
                    <Fragment key={h.id}>
                      <tr>
                        <td>{h.handoverNo}</td><td>{h.name}</td><td>{new Date(h.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</td>
                        <td className="num"><b>{rs(h.amount)}</b></td><td>{h.remarks ?? ''}</td>
                        <td>{can('accounts:update') && count?.id !== h.id && <button className="primary" onClick={() => setCount({ id: h.id, amount: String(Number(h.amount)), remarks: '' })}>Count &amp; receive</button>}</td>
                      </tr>
                      {count && count.id === h.id && (
                        <tr className="sel">
                          <td colSpan={6}>
                            <div className="row" style={{ gap: 10, alignItems: 'flex-end' }}>
                              <label>Cash counted (₹)<input inputMode="decimal" value={count.amount} onChange={(e) => setCount({ ...count, amount: e.target.value.replace(/[^\d.]/g, '') })} style={{ width: 140 }} /></label>
                              <label style={{ flex: 1 }}>{short ? 'Why short? (needed)' : 'Remarks (optional)'}<input value={count.remarks} onChange={(e) => setCount({ ...count, remarks: e.target.value })} /></label>
                              {short && <span className="neg">Short by {rs(Number(h.amount) - Number(count.amount))}</span>}
                              <button className="primary" disabled={act.busy || count.amount === '' || (short && !count.remarks.trim())} onClick={receive}>{short ? 'Mark short' : 'Mark received'}</button>
                              <button onClick={() => setCount(null)}>Cancel</button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="panel" style={{ marginBottom: 16 }}>
            <h2>Staff-wise</h2>
            <table>
              <thead><tr><th>Staff</th><th className="num">Pickups</th><th className="num">Delivered</th><th className="num">Not delivered</th><th className="num">Cash</th><th className="num">UPI</th><th className="num">Handed over</th><th className="num">Received</th><th className="num">In hand now</th><th /></tr></thead>
              <tbody>
                {d.rows.map((x: any) => (
                  <tr key={x.userId} className={open === x.userId ? 'sel' : ''}>
                    <td><b>{x.name}</b><div className="muted" style={{ fontSize: 12 }}>{x.role}</div></td>
                    <td className="num">{x.pickups}</td>
                    <td className="num">{x.delivered}{x.toPayMissingCash > 0 && <div className="neg" style={{ fontSize: 11 }}>{x.toPayMissingCash} to-pay, no cash entry</div>}</td>
                    <td className="num">{x.undelivered}</td>
                    <td className="num">{rs(x.cash)}</td>
                    <td className="num">{rs(x.upi)}</td>
                    <td className="num">{rs(x.handedOver)}</td>
                    <td className="num">{rs(x.received)}{Number(x.short) > 0 && <div className="neg" style={{ fontSize: 11 }}>short {rs(x.short)}</div>}</td>
                    <td className="num"><b className={Number(x.inHand) > 0 ? 'warn' : ''}>{rs(x.inHand)}</b></td>
                    <td><button onClick={() => setOpen(open === x.userId ? null : x.userId)}>{open === x.userId ? 'Hide' : 'Details'}</button></td>
                  </tr>
                ))}
                {!d.rows.length && <tr><td colSpan={10} className="muted">No field activity on these days.</td></tr>}
              </tbody>
            </table>
          </div>

          {open && staff.data && (
            <div className="panel" style={{ marginBottom: 16 }}>
              <h2>{d.rows.find((x: any) => x.userId === open)?.name} · {f.to}</h2>
              <table>
                <thead><tr><th>Time</th><th>Type</th><th>AWB</th><th>Mode</th><th className="num">Amount</th><th>Status</th><th>Note</th></tr></thead>
                <tbody>
                  {staff.data.entries.map((e: any) => (
                    <tr key={e.id}><td>{time(e.createdAt)}</td><td>{KIND[e.kind]}</td><td>{e.awbNo ?? ''}</td><td>{e.mode}</td><td className="num">{rs(e.amount)}</td><td>{e.mode === 'UPI' ? 'UPI' : e.handedOver ? 'Handed over' : 'In hand'}</td><td>{e.note ?? ''}</td></tr>
                  ))}
                  {!staff.data.entries.length && <tr><td colSpan={7} className="muted">No cash entries on {f.to}.</td></tr>}
                </tbody>
              </table>
              {staff.data.deliveries.some((x: any) => x.toPay !== null && !x.cashEntered && x.result === 'DELIVERED') && (
                <p className="neg">To-pay delivered without cash entry: {staff.data.deliveries.filter((x: any) => x.toPay !== null && !x.cashEntered && x.result === 'DELIVERED').map((x: any) => `${x.awbNo} (${rs(x.toPay)})`).join(', ')}</p>
              )}
            </div>
          )}

          {d.handovers.length > 0 && (
            <div className="panel">
              <h2>Hand-overs</h2>
              <table>
                <thead><tr><th>No.</th><th>Staff</th><th>Given at</th><th className="num">Amount</th><th className="num">Received</th><th>Status</th><th>Remarks</th></tr></thead>
                <tbody>
                  {d.handovers.map((h: any) => (
                    <tr key={h.id}><td>{h.handoverNo}</td><td>{h.name}</td><td>{new Date(h.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</td><td className="num">{rs(h.amount)}</td><td className="num">{h.receivedAmt !== null ? rs(h.receivedAmt) : ''}</td><td><span className={`badge ${h.status}`}>{h.status}</span></td><td>{h.remarks ?? ''}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Shell>
  );
}
