'use client';

import { useState } from 'react';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

const DATE_FIELDS: [string, string][] = [['booking', 'Booking date'], ['invoice', 'Invoice date'], ['delivery', 'Delivery date'], ['inscan', 'In-scan date'], ['appointment', 'Appointment date']];

/**
 * Runs a saved report (ITD custom report page): date range + usual filters, paged table with
 * totals of number columns, CSV export of every row. `base` is /report-builder/reports or /portal/reports.
 */
export default function ReportRunner({ base, id, portal = false, canExport = true }: { base: string; id: string; portal?: boolean; canExport?: boolean }) {
  const [f, setF] = useState({ from: monthStart(), to: istToday(), dateField: 'booking', customerId: '', serviceId: '', hubId: '', destCountry: '', awb: '' });
  const [applied, setApplied] = useState(f);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const query = qs({ ...applied, page: String(page), pageSize: String(pageSize) });
  const r = useApi<any>(id ? `${base}/${id}/run?${query}` : null);
  const customers = useApi<{ items: any[] }>(portal ? null : '/customers?pageSize=500');
  const services = useApi<any[]>(portal ? null : '/services');
  const hubs = useApi<any[]>(portal ? null : '/hubs');
  const act = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const d = r.data;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.pageSize)) : 1;
  const cell = (v: unknown, num: boolean) => (v === null || v === undefined || v === '' ? '' : num ? Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3 }) : String(v));

  return (
    <>
      <form className="panel row compact" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(f); }}>
        <label>Date on<select value={f.dateField} onChange={set('dateField')}>{DATE_FIELDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>From<input type="date" value={f.from} onChange={set('from')} required /></label>
        <label>To<input type="date" value={f.to} onChange={set('to')} required /></label>
        {!portal && <label>Customer<select value={f.customerId} onChange={set('customerId')}><option value="">All</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>}
        {!portal && <label>Service<select value={f.serviceId} onChange={set('serviceId')}><option value="">All</option>{services.data?.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}</select></label>}
        {!portal && <label>Hub<select value={f.hubId} onChange={set('hubId')}><option value="">All</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>}
        <label>Destination<input value={f.destCountry} onChange={set('destCountry')} maxLength={2} placeholder="US" style={{ width: 70 }} /></label>
        <label style={{ flex: 1, minWidth: 200 }}>AWB / forwarding no. (many: comma or space)<input value={f.awb} onChange={set('awb')} /></label>
        <button className="primary" disabled={r.loading}>{r.loading ? 'Loading…' : 'Show'}</button>
        {canExport && <button type="button" onClick={() => act.run(() => openFile(`${base}/${id}/run.csv?${qs(applied)}`, `${(d?.report.name ?? 'report').replace(/\W+/g, '-')}-${applied.from}-${applied.to}.csv`))}>Export CSV</button>}
      </form>
      <ErrorBox error={r.error || act.error} />
      {d && (
        <div className="panel">
          <div className="row" style={{ marginBottom: 8 }}>
            <b>{d.report.name}</b><span className="muted">{d.total.toLocaleString('en-IN')} AWBs</span>
            <div className="spacer" />
            <label className="check-inline">Rows<select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>{[50, 100, 250, 500].map((n) => <option key={n}>{n}</option>)}</select></label>
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Prev</button>
            <span className="muted">Page {page} / {pages}</span>
            <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next ›</button>
          </div>
          <div className="table-scroll">
            <table className="dense">
              <thead><tr><th className="r">#</th>{d.columns.map((c: any) => <th key={c.key} className={c.num ? 'r' : ''}>{c.label}</th>)}</tr></thead>
              <tbody>
                {d.rows.map((row: unknown[], i: number) => (
                  <tr key={i}><td className="r muted">{(page - 1) * d.pageSize + i + 1}</td>{row.map((v, j) => <td key={j} className={d.columns[j].num ? 'r' : ''}>{cell(v, d.columns[j].num)}</td>)}</tr>
                ))}
                {!d.rows.length && <tr><td colSpan={d.columns.length + 1} className="muted">No AWBs for these filters.</td></tr>}
              </tbody>
              {d.rows.length > 0 && d.totals.some((t: unknown) => t !== null) && (
                <tfoot><tr><td>Page total</td>{d.totals.map((t: number | null, j: number) => <td key={j} className="r">{t === null ? '' : cell(t, true)}</td>)}</tr></tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </>
  );
}
