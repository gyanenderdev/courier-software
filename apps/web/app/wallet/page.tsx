'use client';

import Link from 'next/link';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useApi } from '@/components/ui';
import { fmt } from '@/lib/api';

/** All prepaid wallets, lowest first to chase recharges. */
export default function Wallets() {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const r = useApi<any>(`/wallets?${new URLSearchParams({ ...(q ? { q } : {}), ...(all ? { all: 'true' } : {}) })}`);
  const d = r.data;
  const rows = d ? [...d.rows].sort((a: any, b: any) => Number(b.low) - Number(a.low) || Number(a.walletBalance) - Number(b.walletBalance)) : [];
  return (
    <Shell title="Wallets">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Prepaid wallets</h1>
        <div className="spacer" />
        <input placeholder="Search customer" value={q} onChange={(e) => setQ(e.target.value)} />
        <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Show all customers</label>
      </div>
      <ErrorBox error={r.error} />
      {d && (
        <div className="grid3" style={{ marginBottom: 16 }}>
          <div className="panel kpi wallet-bal"><span className="muted">Money in wallets</span><b>₹ {fmt.money(d.totals.balance)}</b></div>
          <div className="panel kpi"><span className="muted">Wallet customers</span><b>{d.totals.enabled}</b></div>
          <div className="panel kpi warn-top"><span className="muted">Below alert level</span><b className={d.totals.low ? 'neg' : ''}>{d.totals.low}</b></div>
        </div>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>Customer</th><th>Wallet</th><th className="r">Balance</th><th className="r">Alert at</th><th>Last entry</th><th /></tr></thead>
          <tbody>
            {rows.map((c: any) => (
              <tr key={c.id}>
                <td><b>{c.code}</b> · {c.name}</td>
                <td>{c.walletEnabled ? <span className="badge ACTIVE">ON</span> : <span className="badge">OFF</span>}{c.low && <> <span className="badge LOW">LOW</span></>}</td>
                <td className="r"><b className={Number(c.walletBalance) < 0 || c.low ? 'neg' : ''}>₹ {fmt.money(c.walletBalance)}</b></td>
                <td className="r">{Number(c.walletLowAlert) > 0 ? `₹ ${fmt.money(c.walletLowAlert)}` : '—'}</td>
                <td>{c.last ? `${fmt.dateTime(c.last.createdAt)} · ${c.last.type.toLowerCase()} ₹ ${fmt.money(Math.abs(Number(c.last.amount)))}` : '—'}</td>
                <td><Link href={`/wallet/${c.id}`} className="button">{c.walletEnabled ? 'Open' : 'Set up'}</Link></td>
              </tr>
            ))}
            {d && !rows.length && <tr><td colSpan={6} className="muted">No wallet customers yet. Tick “Show all customers” to switch one on.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
