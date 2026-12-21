'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';

const BUCKETS = ['0-30', '31-60', '61-90', '90+'];

/** ITD Outstanding: filters, unbilled count, debit / credit, balance with and without unbilled, drill-down. */
export default function Outstanding() {
  const [f, setF] = useState<Record<string, string>>({ excludeZero: 'true', excludeNegative: '' });
  const [qs, setQs] = useState('excludeZero=true');
  const { data, error, loading } = useApi<any>(`/accounts/outstanding?${qs}`);
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const staff = useApi<any[]>('/staff');
  const hubs = useApi<any[]>('/hubs');
  const TYPES = ['Corporate', 'Retail', 'Franchise', 'Agent', 'E-commerce'].map((x) => ({ code: x, name: x }));
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const act = useAction();
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const check = (k: string) => (e: { target: { checked: boolean } }) => setF({ ...f, [k]: e.target.checked ? 'true' : 'false' });
  const sel = (k: string, label: string, rows: any[] | null | undefined, lbl: (x: any) => string, val: (x: any) => string = (x) => x.id) => (
    <label>{label}<select value={f[k] ?? ''} onChange={set(k)}><option value="">All</option>{rows?.map((x) => <option key={val(x)} value={val(x)}>{lbl(x)}</option>)}</select></label>
  );
  return (
    <Shell title="Outstanding">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Customer outstanding</h1>
        <div className="spacer" />
        {can('accounts:export') && <button onClick={() => act.run(() => openFile('/reports/outstanding.csv', 'outstanding.csv'))}>Export CSV (ageing)</button>}
      </div>
      <form className="panel awb-filters" onSubmit={(e) => { e.preventDefault(); setQs(new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()); }}>
        <div className="row">
          {!!companies.data?.length && sel('companyId', 'Billing company', companies.data, (x) => x.name)}
          {sel('salesmanId', 'Salesman', staff.data, (x) => x.name)}
          {sel('customerType', 'Customer type', TYPES, (x) => x.name, (x) => x.code ?? x.name)}
          {sel('hubId', 'Hub', hubs.data, (x) => x.code)}
          <label>Status<select value={f.active ?? ''} onChange={set('active')}><option value="">All</option><option value="true">Active</option><option value="false">Inactive</option></select></label>
          <label>Until<input type="date" value={f.to ?? ''} onChange={set('to')} /></label>
          <label className="check"><input type="checkbox" checked={f.excludeZero === 'true'} onChange={check('excludeZero')} /> Exclude zero</label>
          <label className="check"><input type="checkbox" checked={f.excludeNegative === 'true'} onChange={check('excludeNegative')} /> Exclude negative</label>
          <button className="primary">Show</button>
        </div>
      </form>
      <ErrorBox error={error || act.error} />
      {data && (
        <>
          <div className="grid3" style={{ marginBottom: 12 }}>
            <div className="panel kpi"><div className="muted">Balance excl. unbilled</div><b>₹ {fmt.money(data.totals.balance)}</b></div>
            <div className="panel kpi"><div className="muted">Unbilled ({data.totals.unbilledCount} AWBs, incl. GST)</div><b>₹ {fmt.money(data.totals.unbilled)}</b></div>
            <div className="panel kpi"><div className="muted">Balance incl. unbilled</div><b>₹ {fmt.money(data.totals.exposure)}</b></div>
          </div>
          <div className="panel">
            <div className="muted" style={{ marginBottom: 6 }}>{loading ? 'Loading…' : `${data.rows.length} customers · as of ${fmt.date(data.asOf)}`}</div>
            <table>
              <thead>
                <tr><th>Customer</th><th>Salesman</th><th className="r">Credit limit</th><th className="r">Unbilled AWBs</th><th className="r">Unbilled</th><th className="r">Debit</th><th className="r">Credit</th><th className="r">Balance incl. unbilled</th><th className="r">Balance excl. unbilled</th>{BUCKETS.map((b) => <th key={b} className="r">{b} days</th>)}<th className="r">On account</th></tr>
              </thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <Fragment key={r.customer.id}>
                    <tr>
                      <td><button type="button" className="link" onClick={() => toggle(r.customer.id)} aria-label="Show invoices">{open.has(r.customer.id) ? '▾' : '▸'}</button> <Link href={`/accounts/ledger/${r.customer.id}`}>{r.customer.code} · {r.customer.name}</Link></td>
                      <td>{r.salesman ?? ''}</td>
                      <td className="r">{Number(r.customer.creditLimit) ? fmt.money(r.customer.creditLimit) : 'No limit'}</td>
                      <td className="r">{r.unbilledCount || '–'}</td>
                      <td className="r">{fmt.money(r.unbilled)}</td>
                      <td className="r">{fmt.money(r.debit)}</td>
                      <td className="r">{fmt.money(r.credit)}</td>
                      <td className={`r ${r.overLimit ? 'neg' : ''}`}><b>{fmt.money(r.balanceInclUnbilled)}</b>{r.overLimit ? ' · over limit' : ''}</td>
                      <td className="r">{fmt.money(r.balanceExclUnbilled)}</td>
                      {BUCKETS.map((b) => <td key={b} className="r">{Number(r.ageing[b]) ? fmt.money(r.ageing[b]) : '–'}</td>)}
                      <td className="r">{Number(r.onAccount) ? fmt.money(r.onAccount) : '–'}</td>
                    </tr>
                    {open.has(r.customer.id) && <Drill id={r.customer.id} />}
                  </Fragment>
                ))}
                {!data.rows.length && <tr><td colSpan={14} className="muted">Nothing outstanding.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Shell>
  );
}

function Drill({ id }: { id: string }) {
  const { data } = useApi<any>(`/accounts/customers/${id}/outstanding`);
  const inv = data?.rows?.[0]?.invoices ?? [];
  return (
    <tr className="drill">
      <td colSpan={14}>
        {!data ? 'Loading…' : !inv.length ? <span className="muted">No open invoices.</span> : (
          <table>
            <thead><tr><th>Invoice</th><th>Date</th><th className="r">Overdue days</th><th className="r">Total</th><th className="r">Received</th><th className="r">Adjusted</th><th className="r">Outstanding</th></tr></thead>
            <tbody>{inv.map((o: any) => (
              <tr key={o.id}><td>{o.invoiceNo}</td><td>{fmt.date(o.invoiceDate)}</td><td className="r">{Math.max(0, Math.floor((Date.now() - new Date(o.invoiceDate).getTime()) / 86_400_000))}</td><td className="r">{fmt.money(o.total)}</td><td className="r">{fmt.money(o.received)}</td><td className="r">{fmt.money(o.adjustments)}</td><td className="r"><b>{fmt.money(o.outstanding)}</b></td></tr>
            ))}</tbody>
          </table>
        )}
      </td>
    </tr>
  );
}
