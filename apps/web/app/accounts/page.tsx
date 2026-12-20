'use client';

import Link from 'next/link';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';

const BUCKETS = ['0-30', '31-60', '61-90', '90+'];

export default function Outstanding() {
  const { data, error } = useApi<any>('/accounts/outstanding');
  const act = useAction();
  return (
    <Shell title="Outstanding">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Customer outstanding</h1>
        <div className="spacer" />
        {can('accounts:export') && <button onClick={() => act.run(() => openFile('/reports/outstanding.csv', 'outstanding.csv'))}>Export CSV (ageing)</button>}
      </div>
      <ErrorBox error={error || act.error} />
      {data && (
        <>
          <div className="grid3" style={{ marginBottom: 16 }}>
            <div className="panel kpi"><div className="muted">Total receivable</div><b>₹ {fmt.money(data.totals.balance)}</b></div>
            <div className="panel kpi"><div className="muted">Booked, not yet invoiced (incl. GST)</div><b>₹ {fmt.money(data.totals.unbilled)}</b></div>
            <div className="panel kpi"><div className="muted">Total exposure</div><b>₹ {fmt.money(data.totals.exposure)}</b></div>
          </div>
          <div className="panel">
            <table>
              <thead>
                <tr><th>Customer</th><th className="r">Balance</th>{BUCKETS.map((b) => <th key={b} className="r">{b} days</th>)}<th className="r">On account</th><th className="r">Unbilled</th><th className="r">Credit limit</th><th className="r">Exposure</th></tr>
              </thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <tr key={r.customer.id}>
                    <td><Link href={`/accounts/ledger/${r.customer.id}`}>{r.customer.code} · {r.customer.name}</Link></td>
                    <td className="r"><b>{fmt.money(r.balance)}</b></td>
                    {BUCKETS.map((b) => <td key={b} className="r">{Number(r.ageing[b]) ? fmt.money(r.ageing[b]) : '–'}</td>)}
                    <td className="r">{Number(r.onAccount) ? fmt.money(r.onAccount) : '–'}</td>
                    <td className="r">{fmt.money(r.unbilled)}</td>
                    <td className="r">{Number(r.customer.creditLimit) ? fmt.money(r.customer.creditLimit) : 'No limit'}</td>
                    <td className={`r ${r.overLimit ? 'neg' : ''}`}>{fmt.money(r.exposure)}{r.overLimit ? ' · over limit' : ''}</td>
                  </tr>
                ))}
                {!data.rows.length && <tr><td colSpan={10} className="muted">Nothing outstanding.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Shell>
  );
}
