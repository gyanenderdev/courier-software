'use client';

import Link from 'next/link';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { EInvoiceBadge, STATE_LABEL } from '@/components/EInvoicePanel';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const STATES = ['PENDING', 'FAILED', 'GENERATED', 'CANCELLED', 'NOT_APPLICABLE'];
const day = (d: Date) => d.toISOString().slice(0, 10);

/** E-invoice register: every invoice and note in the period with its IRN state; bulk generate. */
export default function EInvoiceRegister() {
  const [from, setFrom] = useState(day(new Date(Date.now() - 30 * 86_400_000)));
  const [to, setTo] = useState(day(new Date()));
  const [state, setState] = useState('');
  const { data, error, reload } = useApi<any>(`/einvoice?from=${from}&to=${to}${state ? `&state=${state}` : ''}`);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<any>(null);
  const act = useAction();
  const key = (r: any) => `${r.kind}:${r.id}`;
  const picked = data?.rows.filter((r: any) => pick[key(r)]) ?? [];
  const canPick = (r: any) => ['PENDING', 'FAILED'].includes(r.state);

  async function bulk() {
    const r = await act.run(() => api('/einvoice/bulk-generate', { body: { docs: picked.map((x: any) => ({ kind: x.kind, id: x.id })) } }));
    if (r) { setResult(r); setPick({}); await reload(); }
  }

  return (
    <Shell title="E-invoice register">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>E-invoice register</h1>
        {data?.mode === 'SANDBOX' && <span className="badge ON_HOLD">Sandbox mode</span>}
        <div className="spacer" />
        {can('companies:update') && <Link className="button" href="/einvoice/settings">Settings</Link>}
      </div>
      <ErrorBox error={error || act.error} />
      <div className="einv-tiles">
        {STATES.map((s) => (
          <button key={s} type="button" className={`einv-tile ${state === s ? 'on' : ''}`} onClick={() => setState(state === s ? '' : s)}>
            <span className="muted">{STATE_LABEL[s]}</span><b>{data?.summary?.[s] ?? 0}</b>
          </button>
        ))}
      </div>
      <div className="panel">
        <div className="row tab-form">
          <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <div className="spacer" />
          {can('invoice:einvoice') && <button className="primary" disabled={act.busy || !picked.length} onClick={bulk}>Generate IRN for {picked.length || ''} selected</button>}
        </div>
        {result && <p className={result.failed ? 'error' : 'muted'}>{result.ok} generated{result.failed ? `, ${result.failed} failed: ${result.results.filter((r: any) => !r.ok).map((r: any) => r.error).join(' | ')}` : ''}</p>}
        <table>
          <thead><tr>
            <th><input type="checkbox" checked={!!data?.rows.filter(canPick).length && data.rows.filter(canPick).every((r: any) => pick[key(r)])} onChange={(e) => setPick(Object.fromEntries((data?.rows ?? []).filter(canPick).map((r: any) => [key(r), e.target.checked])))} /></th>
            <th>Type</th><th>Doc no.</th><th>Date</th><th>Customer</th><th>GSTIN</th><th className="r">Total</th><th>State</th><th>IRN / ack no.</th>
          </tr></thead>
          <tbody>
            {data?.rows.map((r: any) => (
              <tr key={key(r)}>
                <td>{canPick(r) && <input type="checkbox" checked={!!pick[key(r)]} onChange={(e) => setPick({ ...pick, [key(r)]: e.target.checked })} />}</td>
                <td>{r.docType}</td>
                <td>{r.kind === 'invoice' ? <Link href={`/invoices/${r.id}`}>{r.docNo}</Link> : r.docNo}</td>
                <td>{fmt.date(r.date)}</td>
                <td>{r.customer.code} · {r.customer.name}</td>
                <td className="mono">{r.customer.gstin ?? '–'}</td>
                <td className="r">{fmt.money(r.total)}</td>
                <td><EInvoiceBadge state={r.state} />{r.reason && r.state !== 'NOT_APPLICABLE' && <div className="muted small">{r.reason}</div>}</td>
                <td className="mono small">{r.irn ? `${r.irn.slice(0, 16)}… · ${r.ackNo}` : ''}</td>
              </tr>
            ))}
            {data && !data.rows.length && <tr><td colSpan={9} className="muted">No documents in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
