'use client';

import Link from 'next/link';
import { FormEvent, useMemo, useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

type Col = { key: string; label: string; group: string; cost: boolean; num: boolean };
type Catalog = { roles: string[]; columns: Col[]; filters: { key: string; label: string }[] };
type Fixed = { name: string; value: string };
type Form = { id?: string; name: string; columns: string[]; filters: Record<string, boolean>; roles: string[]; portal: boolean; active: boolean; settings: { fixedColumns: Fixed[] } };
const EMPTY: Form = { name: '', columns: ['awbNo', 'bookingDate', 'customerName', 'destination', 'chargeableWeight', 'taxableAmount'], filters: {}, roles: [], portal: false, active: true, settings: { fixedColumns: [] } };

/** ITD Master > Report Master: design a report once (columns + switches + who may run it), run it from Reports. */
export default function ReportBuilder() {
  const cat = useApi<Catalog>('/report-builder/catalog');
  const list = useApi<any[]>('/report-builder/reports');
  const act = useAction();
  const [f, setF] = useState<Form | null>(null);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState('');
  const cols = cat.data?.columns ?? [];
  const byKey = useMemo(() => new Map(cols.map((c) => [c.key, c])), [cols]);
  const groups = useMemo(() => [...new Set(cols.map((c) => c.group))], [cols]);
  const edit = can('reports:update');

  const open = (r?: any) => {
    setMsg('');
    setF(r ? { id: r.id, name: r.name, columns: r.columns, filters: r.filters ?? {}, roles: r.roles ?? [], portal: r.portal, active: r.active, settings: { fixedColumns: r.settings?.fixedColumns ?? [] } } : { ...EMPTY, columns: EMPTY.columns.filter((k) => byKey.has(k)) });
  };
  const toggleCol = (k: string) => f && setF({ ...f, columns: f.columns.includes(k) ? f.columns.filter((x) => x !== k) : [...f.columns, k] });
  const move = (i: number, d: number) => {
    if (!f) return;
    const c = [...f.columns];
    const j = i + d;
    if (j < 0 || j >= c.length) return;
    [c[i], c[j]] = [c[j], c[i]];
    setF({ ...f, columns: c });
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!f) return;
    const { id, ...body } = f;
    const r = await act.run(() => api<any>(id ? `/report-builder/reports/${id}` : '/report-builder/reports', { method: id ? 'PATCH' : 'POST', body }));
    if (r) { setF({ ...f, id: r.id }); setMsg(`Saved "${r.name}"`); void list.reload(); }
  };
  const remove = async () => {
    if (!f?.id || !confirm(`Delete report "${f.name}"?`)) return;
    const r = await act.run(() => api(`/report-builder/reports/${f.id}`, { method: 'DELETE' }));
    if (r) { setF(null); void list.reload(); }
  };
  const copy = () => f && setF({ ...f, id: undefined, name: `${f.name} (copy)` });
  const q = search.trim().toLowerCase();
  const costPicked = f?.columns.some((k) => byKey.get(k)?.cost);

  return (
    <Shell title="Report builder">
      <h1>Reports</h1>
      <ReportTabs />
      <ErrorBox error={cat.error || list.error || act.error} />
      <div className="rb">
        <div className="panel rb-list">
          <div className="row" style={{ marginBottom: 6 }}><b>Saved reports</b><div className="spacer" />{can('reports:create') && <button className="primary" onClick={() => open()}>+ New report</button>}</div>
          <table className="dense">
            <thead><tr><th>Name</th><th className="r">Cols</th><th></th></tr></thead>
            <tbody>
              {list.data?.map((r) => (
                <tr key={r.id} className={f?.id === r.id ? 'sel' : ''}>
                  <td>
                    <Link href={`/reports/custom?id=${r.id}`}>{r.name}</Link>
                    {!r.active && <span className="badge CANCELLED" style={{ marginLeft: 6 }}>Off</span>}
                    {r.portal && <span className="badge RECEIVED" style={{ marginLeft: 6 }}>Portal</span>}
                  </td>
                  <td className="r">{(r.columns as string[]).length}</td>
                  <td className="r">{edit && <button className="link" onClick={() => open(r)}>Edit</button>}</td>
                </tr>
              ))}
              {list.data && !list.data.length && <tr><td colSpan={3} className="muted">No reports yet. Make one with “New report”.</td></tr>}
            </tbody>
          </table>
        </div>

        {f && cat.data && (
          <form className="panel rb-form" onSubmit={save}>
            <div className="row">
              <label style={{ flex: 1 }}>Report name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={120} /></label>
              <label className="check-inline"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active</label>
              <label className="check-inline" title="Customers see it under Reports in their portal (own AWBs only)"><input type="checkbox" checked={f.portal} onChange={(e) => setF({ ...f, portal: e.target.checked })} />Customer portal</label>
            </div>
            {f.portal && costPicked && <div className="error">Vendor / cost columns cannot be on a portal report. Remove them or untick Customer portal.</div>}

            <div className="rb-grid">
              <div>
                <h3>Columns <span className="muted">({f.columns.length} picked)</span></h3>
                <input placeholder="Search columns…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: '100%', marginBottom: 6 }} />
                <div className="rb-cols">
                  {groups.map((g) => {
                    const items = cols.filter((c) => c.group === g && (!q || c.label.toLowerCase().includes(q)));
                    if (!items.length) return null;
                    return (
                      <fieldset key={g}>
                        <legend>{g}</legend>
                        {items.map((c) => (
                          <label key={c.key} className="check-inline"><input type="checkbox" checked={f.columns.includes(c.key)} onChange={() => toggleCol(c.key)} />{c.label}{c.cost && <span className="muted"> (cost)</span>}</label>
                        ))}
                      </fieldset>
                    );
                  })}
                </div>
              </div>
              <div>
                <h3>Column order</h3>
                <ol className="rb-order">
                  {f.columns.map((k, i) => (
                    <li key={k}>
                      <span>{byKey.get(k)?.label ?? k}</span>
                      <button type="button" className="link" onClick={() => move(i, -1)} disabled={i === 0} title="Move up">▲</button>
                      <button type="button" className="link" onClick={() => move(i, 1)} disabled={i === f.columns.length - 1} title="Move down">▼</button>
                      <button type="button" className="link" onClick={() => toggleCol(k)} title="Remove">✕</button>
                    </li>
                  ))}
                </ol>
                <h3>Filters (always applied)</h3>
                <div className="rb-switches">
                  {cat.data.filters.map((x) => (
                    <label key={x.key} className="check-inline"><input type="checkbox" checked={!!f.filters[x.key]} onChange={(e) => setF({ ...f, filters: { ...f.filters, [x.key]: e.target.checked } })} />{x.label}</label>
                  ))}
                </div>
                <h3>Fixed columns <span className="muted">(same value on every row, at the end)</span></h3>
                {f.settings.fixedColumns.map((c, i) => (
                  <div key={i} className="row" style={{ gap: 6, marginBottom: 4 }}>
                    <input placeholder="Column name" value={c.name} onChange={(e) => setF({ ...f, settings: { fixedColumns: f.settings.fixedColumns.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) } })} />
                    <input placeholder="Value" value={c.value} onChange={(e) => setF({ ...f, settings: { fixedColumns: f.settings.fixedColumns.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) } })} />
                    <button type="button" className="link" onClick={() => setF({ ...f, settings: { fixedColumns: f.settings.fixedColumns.filter((_, j) => j !== i) } })}>✕</button>
                  </div>
                ))}
                {f.settings.fixedColumns.length < 10 && <button type="button" className="link" onClick={() => setF({ ...f, settings: { fixedColumns: [...f.settings.fixedColumns, { name: '', value: '' }] } })}>+ Add fixed column</button>}
                <h3>Who can run it <span className="muted">(none ticked = every role with Reports)</span></h3>
                <div className="rb-switches">
                  {cat.data.roles.map((r) => (
                    <label key={r} className="check-inline"><input type="checkbox" checked={f.roles.includes(r)} onChange={(e) => setF({ ...f, roles: e.target.checked ? [...f.roles, r] : f.roles.filter((x) => x !== r) })} />{r}</label>
                  ))}
                </div>
              </div>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="primary" disabled={act.busy || !f.columns.length || (f.portal && costPicked)}>{f.id ? 'Save changes' : 'Create report'}</button>
              {f.id && <Link href={`/reports/custom?id=${f.id}`}>Run report →</Link>}
              {msg && <span className="ok">{msg}</span>}
              <div className="spacer" />
              {f.id && can('reports:create') && <button type="button" onClick={copy}>Copy as new</button>}
              {f.id && can('reports:delete') && <button type="button" className="danger" onClick={remove}>Delete</button>}
              <button type="button" onClick={() => setF(null)}>Close</button>
            </div>
          </form>
        )}
        {!f && <div className="panel muted rb-form">Pick a report on the left to edit it, or click its name to run it. A report is a list of AWB columns plus fixed filters (like “only unbilled” or “POD missing”); dates, customer, service and hub are chosen when you run it.</div>}
      </div>
    </Shell>
  );
}
