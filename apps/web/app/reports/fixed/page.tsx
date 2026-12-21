'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { can, openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

type Def = { key: string; group: string; title: string; itd?: string; filters: string[]; options: { key: string; label: string }[] };
const PAGE = 200;

/** ITD Report menu: billing, accounts, performance, AWB history, manifest / DRS / pickup reports. */
export default function FixedReports() {
  const defs = useApi<Def[]>('/fixed-reports');
  const [key, setKey] = useState('');
  const def = defs.data?.find((d) => d.key === key);
  const has = (f: string) => !!def?.filters.includes(f);
  const [f, setF] = useState({ from: monthStart(), to: istToday(), year: istToday().slice(0, 4), customerId: '', serviceId: '', vendorId: '', hubId: '', companyId: '', salesmanId: '', awb: '', manifest: '', dest: '' });
  const [opts, setOpts] = useState<string[]>([]);
  const [query, setQuery] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const r = useApi<any>(query && key ? `/fixed-reports/${key}?${query}` : null);
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const services = useApi<any[]>('/services');
  const vendors = useApi<any[]>('/vendors');
  const hubs = useApi<any[]>('/hubs');
  const companies = useApi<any[]>('/companies');
  const staff = useApi<any[]>('/staff');
  const act = useAction();
  const groups = useMemo(() => [...new Set((defs.data ?? []).map((d) => d.group))], [defs.data]);

  useEffect(() => { const k = new URLSearchParams(window.location.search).get('r'); if (k) setKey(k); }, []);
  useEffect(() => { if (!key && defs.data?.length) setKey(defs.data[0].key); }, [defs.data, key]);

  const pick = (k: string) => { setKey(k); setQuery(null); setOpts([]); setPage(1); window.history.replaceState(null, '', `/reports/fixed?r=${k}`); };
  const build = () => {
    const dates = has('dates') ? { from: f.from, to: f.to } : has('asOf') ? { to: f.to } : {};
    return qs({
      ...dates, year: has('year') ? f.year : undefined,
      customerId: has('customer') ? f.customerId : undefined, serviceId: has('service') ? f.serviceId : undefined, vendorId: has('vendor') ? f.vendorId : undefined,
      hubId: has('hub') ? f.hubId : undefined, companyId: has('company') ? f.companyId : undefined, salesmanId: has('salesman') ? f.salesmanId : undefined,
      awb: has('awb') ? f.awb : undefined, manifest: has('manifest') ? f.manifest : undefined, dest: has('dest') ? f.dest : undefined, options: opts.join(',') || undefined,
    });
  };
  const show = (e: FormEvent) => { e.preventDefault(); setPage(1); setQuery(build()); if (query === build()) void r.reload(); };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const d = r.data;
  const pages = d ? Math.max(1, Math.ceil(d.rows.length / PAGE)) : 1;
  const cell = (v: unknown, n: boolean) => (v === null || v === undefined || v === '' ? '' : n ? Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3 }) : String(v));

  return (
    <Shell title="All reports">
      <h1>Reports</h1>
      <ReportTabs />
      <ErrorBox error={defs.error || r.error || act.error} />
      <div className="fr">
        <nav className="panel fr-nav">
          {groups.map((g) => (
            <div key={g}>
              <div className="fr-group">{g}</div>
              {defs.data!.filter((x) => x.group === g).map((x) => (
                <button key={x.key} type="button" className={x.key === key ? 'on' : ''} onClick={() => pick(x.key)} title={x.itd ? `Also called: ${x.itd}` : undefined}>{x.title}</button>
              ))}
            </div>
          ))}
        </nav>
        <div style={{ minWidth: 0 }}>
          {def && (
            <form className="panel row compact" onSubmit={show}>
              <div style={{ width: '100%' }}><b>{def.title}</b>{def.itd && <span className="muted"> · also called: {def.itd}</span>}</div>
              {has('dates') && <><label>From<input type="date" value={f.from} onChange={set('from')} required /></label><label>To<input type="date" value={f.to} onChange={set('to')} required /></label></>}
              {has('asOf') && <label>As of<input type="date" value={f.to} onChange={set('to')} required /></label>}
              {has('year') && <label>{def.key.includes('quarterly') ? 'FY starting' : 'Year'}<input type="number" min={2000} max={2100} value={f.year} onChange={set('year')} style={{ width: 90 }} /></label>}
              {has('customer') && <label>Customer<select value={f.customerId} onChange={set('customerId')}><option value="">All</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>}
              {has('service') && <label>Service<select value={f.serviceId} onChange={set('serviceId')}><option value="">All</option>{services.data?.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}</select></label>}
              {has('vendor') && <label>Vendor<select value={f.vendorId} onChange={set('vendorId')}><option value="">All</option>{vendors.data?.map((v) => <option key={v.id} value={v.id}>{v.code}</option>)}</select></label>}
              {has('hub') && <label>Hub<select value={f.hubId} onChange={set('hubId')}><option value="">All</option>{hubs.data?.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</select></label>}
              {has('company') && <label>Company<select value={f.companyId} onChange={set('companyId')}><option value="">All</option>{companies.data?.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</select></label>}
              {has('salesman') && <label>Salesman<select value={f.salesmanId} onChange={set('salesmanId')}><option value="">All</option>{staff.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
              {has('manifest') && <label>Manifest / run no.<input value={f.manifest} onChange={set('manifest')} style={{ width: 130 }} /></label>}
              {has('dest') && <label>Destination<input value={f.dest} onChange={set('dest')} placeholder="country code or city" style={{ width: 140 }} /></label>}
              {has('awb') && <label style={{ flex: 1, minWidth: 180 }}>AWB / forwarding no.<input value={f.awb} onChange={set('awb')} placeholder="many: comma or space" /></label>}
              {def.options.map((o) => (
                <label key={o.key} className="check-inline"><input type="checkbox" checked={opts.includes(o.key)} onChange={(e) => setOpts(e.target.checked ? [...opts, o.key] : opts.filter((x) => x !== o.key))} />{o.label}</label>
              ))}
              <div className="spacer" />
              <button className="primary" disabled={r.loading}>{r.loading ? 'Loading…' : 'Show'}</button>
              {can('reports:export') && <button type="button" onClick={() => act.run(() => openFile(`/fixed-reports/${key}/export.csv?${build()}`, `${key}.csv`))}>Export CSV</button>}
            </form>
          )}
          {d && d.key === key && (
            <div className="panel">
              <div className="row" style={{ marginBottom: 8 }}>
                <span className="muted">{d.rows.length.toLocaleString('en-IN')} {d.rows.length === 1 ? 'row' : 'rows'}{d.truncated ? ' (first 5,000 shown; export gives up to 50,000)' : ''}</span>
                {d.note && <span className="muted">· {d.note}</span>}
                <div className="spacer" />
                {pages > 1 && <><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Prev</button><span className="muted">Page {page} / {pages}</span><button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next ›</button></>}
              </div>
              <div className="table-scroll">
                <table className="dense">
                  <thead><tr>{d.columns.map((c: any, i: number) => <th key={i} className={c.num ? 'r' : ''}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {d.rows.slice((page - 1) * PAGE, page * PAGE).map((row: unknown[], i: number) => (
                      <tr key={i}>{row.map((v, j) => <td key={j} className={d.columns[j].num ? 'r' : ''}>{cell(v, d.columns[j].num)}</td>)}</tr>
                    ))}
                    {!d.rows.length && <tr><td colSpan={d.columns.length} className="muted">Nothing for these filters.</td></tr>}
                  </tbody>
                  {d.rows.length > 0 && d.totals.some((t: unknown) => t !== null) && (
                    <tfoot><tr>{d.totals.map((t: number | null, j: number) => <td key={j} className={j === 0 ? '' : 'r'}>{j === 0 && t === null ? 'Total' : t === null ? '' : cell(t, true)}</td>)}</tr></tfoot>
                  )}
                </table>
              </div>
            </div>
          )}
          {def && !query && <div className="panel muted">Set the filters and press Show.</div>}
        </div>
      </div>
    </Shell>
  );
}
