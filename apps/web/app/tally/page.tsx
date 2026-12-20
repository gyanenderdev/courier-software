'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

const KINDS = [
  ['invoices', 'Sales invoices'],
  ['notes', 'Credit / debit notes'],
  ['receipts', 'Receipts'],
  ['bills', 'Vendor bills'],
  ['payments', 'Vendor payments'],
] as const;

export default function TallyExport() {
  const companies = useApi<any[]>('/companies');
  const [f, setF] = useState({ companyId: '', from: monthStart(), to: istToday(), onlyNew: true });
  const [kinds, setKinds] = useState<string[]>(KINDS.map(([k]) => k));
  const [preview, setPreview] = useState<any | null>(null);
  const [done, setDone] = useState<any | null>(null);
  const history = useApi<any[]>('/tally/exports');
  const act = useAction();
  useEffect(() => { if (!f.companyId && companies.data?.length) setF((x) => ({ ...x, companyId: companies.data![0].id })); }, [companies.data, f.companyId]);
  const query = { ...f, onlyNew: String(f.onlyNew), kinds: kinds.join(',') };
  const change = (patch: Partial<typeof f>) => { setF({ ...f, ...patch }); setPreview(null); setDone(null); };

  const load = () => act.run(async () => { setDone(null); setPreview(await api(`/tally/preview?${qs(query)}`)); });
  const exportNow = () => act.run(async () => {
    const r = await api('/tally/exports', { body: { ...f, kinds } });
    setDone(r);
    setPreview(null);
    await history.reload();
    await openFile(`/tally/exports/${r.id}/download`, `tally-vouchers-${f.from}-to-${f.to}.xml`);
  });
  const total = preview ? Object.values(preview.counts).reduce((t: number, c: any) => t + c.count, 0) : 0;

  return (
    <Shell title="Tally export">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Tally export</h1>
        <div className="spacer" />
        <Link href="/tally/settings" className="button">Ledger names</Link>
        {f.companyId && <button onClick={() => act.run(() => openFile(`/tally/masters/${f.companyId}`, 'tally-party-ledgers.xml'))}>Party ledgers file</button>}
      </div>
      <ErrorBox error={act.error || companies.error} />
      <div className="panel">
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label>Company<select value={f.companyId} onChange={(e) => change({ companyId: e.target.value })}>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
          <label>From<input type="date" value={f.from} onChange={(e) => change({ from: e.target.value })} /></label>
          <label>To<input type="date" value={f.to} onChange={(e) => change({ to: e.target.value })} /></label>
          <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={f.onlyNew} onChange={(e) => change({ onlyNew: e.target.checked })} />Only entries not sent to Tally yet</label>
          <div className="spacer" />
          <button className="primary" disabled={act.busy || !f.companyId || !kinds.length} onClick={load}>Preview</button>
        </div>
        <div className="row" style={{ marginTop: 10, gap: 16 }}>
          {KINDS.map(([k, label]) => (
            <label key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, color: 'var(--text)' }}>
              <input type="checkbox" checked={kinds.includes(k)} onChange={(e) => { setKinds(e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k)); setPreview(null); }} />{label}
            </label>
          ))}
        </div>
      </div>

      {done && (
        <div className="panel" style={{ background: '#e9f7ef', borderColor: '#b7e2c6' }}>
          <b>{done.vouchers} vouchers exported.</b> The XML file is downloading. In Tally: Gateway → Import → Vouchers, and pick this file. These entries won’t come again with “only new” ticked.
          {done.warnings?.length > 0 && <div className="muted" style={{ marginTop: 6 }}>{done.warnings.join(' ')}</div>}
        </div>
      )}

      {preview && (
        <>
          <div className="grid4" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', marginBottom: 16 }}>
            {KINDS.map(([k, label]) => (
              <div key={k} className="panel kpi" style={{ opacity: kinds.includes(k) ? 1 : 0.45 }}>
                <span className="muted">{label}</span>
                <b style={{ fontSize: 18 }}>{preview.counts[k].count}</b>
                <span className="muted">₹ {fmt.money(preview.counts[k].amount)}</span>
              </div>
            ))}
          </div>
          {preview.issues.length > 0 && <ul className="checks" style={{ marginBottom: 16 }}>{preview.issues.map((i: string) => <li key={i} className={i.includes('balance') ? 'error' : 'warning'}>{i}</li>)}</ul>}
          <div className="panel">
            <div className="row" style={{ marginBottom: 10 }}>
              <h3 className="sec-title" style={{ margin: 0 }}>Vouchers ({total})</h3>
              <div className="spacer" />
              {can('accounts:export') && <button className="primary" disabled={act.busy || !total} onClick={exportNow}>{act.busy ? 'Working…' : `Export ${total} vouchers to XML`}</button>}
            </div>
            <table>
              <thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Party</th><th>Ledger</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
              <tbody>
                {preview.vouchers.map((v: any, i: number) =>
                  v.lines.map((l: any, j: number) => (
                    <tr key={`${i}-${j}`} style={j === 0 ? { borderTop: '2px solid #dfe7ef' } : undefined}>
                      <td>{j === 0 && fmt.date(v.date)}</td>
                      <td>{j === 0 && v.type}</td>
                      <td>{j === 0 && <b>{v.number}</b>}</td>
                      <td>{j === 0 && v.party}</td>
                      <td>{l.ledger}</td>
                      <td className="r">{l.debit && fmt.money(l.debit)}</td>
                      <td className="r">{l.credit && fmt.money(l.credit)}</td>
                    </tr>
                  )),
                )}
                {!preview.vouchers.length && <tr><td colSpan={7} className="muted">Nothing to export for this period.</td></tr>}
              </tbody>
            </table>
            {preview.more > 0 && <p className="muted">…and {preview.more} more vouchers (all are in the file).</p>}
          </div>
        </>
      )}

      <div className="panel">
        <h3 className="sec-title">Earlier exports</h3>
        <table>
          <thead><tr><th>When</th><th>Company</th><th>Period</th><th>Entries</th><th>By</th><th></th></tr></thead>
          <tbody>
            {history.data?.map((r) => (
              <tr key={r.id}>
                <td>{fmt.dateTime(r.createdAt)}</td>
                <td>{r.company}</td>
                <td>{fmt.date(r.fromDate)} – {fmt.date(r.toDate)}{!r.onlyNew && <span className="muted"> (all)</span>}</td>
                <td>{KINDS.filter(([k]) => r.counts[k]?.count).map(([k, l]) => `${r.counts[k].count} ${l.toLowerCase()}`).join(', ')}</td>
                <td>{r.by}</td>
                <td><button className="link" onClick={() => act.run(() => openFile(`/tally/exports/${r.id}/download`, `tally-${r.id}.xml`))}>Download again</button></td>
              </tr>
            ))}
            {history.data && !history.data.length && <tr><td colSpan={6} className="muted">No exports yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
