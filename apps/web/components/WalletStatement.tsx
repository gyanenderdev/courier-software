'use client';

import { useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { fmt, openFile } from '@/lib/api';
import { istToday } from '@/lib/reports';

const monthAgo = () => new Date(Date.now() + 330 * 60_000 - 30 * 86_400_000).toISOString().slice(0, 10);
const signed = (v: unknown) => {
  const n = Number(v);
  return <span className={n < 0 ? 'neg' : 'pos'}>{n < 0 ? '−' : '+'} ₹ {fmt.money(Math.abs(n))}</span>;
};

/** Wallet balance cards and the statement table; used by staff and on the portal. */
export default function WalletStatement({ base, csv, reloadKey = 0, canCsv = true }: { base: string; csv: string; reloadKey?: number; canCsv?: boolean }) {
  const [range, setRange] = useState({ from: monthAgo(), to: istToday() });
  const st = useApi<any>(`${base}?from=${range.from}&to=${range.to}&k=${reloadKey}`);
  const act = useAction();
  const d = st.data;
  return (
    <>
      <ErrorBox error={st.error || act.error} />
      {d && (
        <div className="grid4" style={{ marginBottom: 16 }}>
          <div className={`panel kpi wallet-bal ${d.low ? 'low' : ''}`}><span className="muted">Wallet balance</span><b className={Number(d.balance) < 0 ? 'neg' : ''}>₹ {fmt.money(d.balance)}</b>{d.low && <span className="neg">Below alert level ₹ {fmt.money(d.lowAlert)}</span>}{!d.walletEnabled && <span className="muted">Wallet is switched off</span>}</div>
          <div className="panel kpi"><span className="muted">Added ({fmt.date(d.from)} – {fmt.date(d.to)})</span><b className="pos">₹ {fmt.money(d.added)}</b></div>
          <div className="panel kpi"><span className="muted">Spent / taken out</span><b>₹ {fmt.money(d.spent)}</b></div>
          <div className="panel kpi"><span className="muted">Low balance alert at</span><b>{Number(d.lowAlert) > 0 ? `₹ ${fmt.money(d.lowAlert)}` : 'Off'}</b></div>
        </div>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 8, alignItems: 'flex-end' }}>
          <h2 style={{ margin: 0 }}>Statement</h2>
          <div className="spacer" />
          <label>From<input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} /></label>
          <label>To<input type="date" value={range.to} max={istToday()} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} /></label>
          {canCsv && <button onClick={() => act.run(() => openFile(`${csv}?from=${range.from}&to=${range.to}`, `wallet-${range.from}-to-${range.to}.csv`))}>Download CSV</button>}
        </div>
        <table>
          <thead><tr><th>Date</th><th>Txn no.</th><th>Type</th><th>AWB</th><th>Details</th><th className="r">Amount</th><th className="r">Balance</th></tr></thead>
          <tbody>
            {d && <tr className="muted-row"><td>{fmt.date(d.from)}</td><td colSpan={5}>Opening balance</td><td className="r">₹ {fmt.money(d.opening)}</td></tr>}
            {d?.entries.map((e: any) => (
              <tr key={e.id}>
                <td>{new Date(e.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</td>
                <td>{e.txnNo}</td>
                <td><span className={`badge W-${e.type}`}>{e.label}</span></td>
                <td>{e.awbNo ?? ''}</td>
                <td>{e.remarks ?? ''}</td>
                <td className="r">{signed(e.amount)}</td>
                <td className="r"><b>₹ {fmt.money(e.balanceAfter)}</b></td>
              </tr>
            ))}
            {d && !d.entries.length && <tr><td colSpan={7} className="muted">No wallet entries in these days.</td></tr>}
            {d && <tr className="muted-row"><td>{fmt.date(d.to)}</td><td colSpan={5}>Closing balance</td><td className="r"><b>₹ {fmt.money(d.closing)}</b></td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
