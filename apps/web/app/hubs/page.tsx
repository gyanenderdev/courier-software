'use client';

import { FormEvent, useState } from 'react';
import HistoryButton from '@/components/History';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

const TYPES = ['ORIGIN', 'TRANSIT', 'DESTINATION', 'BRANCH', 'FRANCHISE'];
const TEXT: [string, string][] = [
  ['code', 'Code *'], ['name', 'Name *'], ['contractHead', 'Contract head'], ['phone', 'Contact no.'], ['email', 'Email'],
  ['airportCode', 'Airport code'], ['airportName', 'Airport name'], ['city', 'City'], ['state', 'State'], ['stateCode', 'State code'],
  ['country', 'Country (2 letters)'], ['trackingName', 'Name in tracking'], ['cashAwbRange', 'Cash AWB range'], ['otherAwbRange', 'Other AWB range'],
];
const UPPER = new Set(['code', 'airportCode', 'country', 'stateCode']);

/** ITD Master > Hub, all fields. */
export default function Hubs() {
  const list = useApi<any[]>('/hubs');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const act = useAction();
  const [f, setF] = useState<Record<string, any> | null>(null);
  const [q, setQ] = useState('');
  const [type, setType] = useState('');

  async function save(e: FormEvent) {
    e.preventDefault();
    const { id, createdAt, ...body } = f!;
    for (const k of Object.keys(body)) if (body[k] === '') body[k] = null;
    if (!body.country) delete body.country;
    if (await act.run(() => api(id ? `/hubs/${id}` : '/hubs', { method: id ? 'PATCH' : 'POST', body }))) {
      setF(null);
      await list.reload();
    }
  }
  const co = (id?: string) => companies.data?.find((c) => c.id === id)?.code ?? '';
  const rows = (list.data ?? []).filter((h) => (!type || h.type === type) && (!q || `${h.code} ${h.name} ${h.city ?? ''}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <Shell title="Hubs">
      <div className="row" style={{ marginBottom: 8 }}>
        <h1 style={{ margin: 0 }}>Hub master</h1>
        <div className="spacer" />
        {can('hubs:create') && <button className="primary" onClick={() => setF({ active: true, isDestination: false, country: 'IN' })}>New hub</button>}
      </div>
      <ErrorBox error={act.error || list.error} />
      {f && (
        <form className="panel" onSubmit={save}>
          <h2>{f.id ? `Edit ${f.code}` : 'New hub'}</h2>
          <div className="grid4">
            {TEXT.map(([k, label]) => (
              <label key={k}>{label}<input required={label.endsWith('*')} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: UPPER.has(k) ? e.target.value.toUpperCase() : e.target.value })} /></label>
            ))}
            <label>Type<select value={f.type ?? ''} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="">—</option>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
            <label>Company<select value={f.companyId ?? ''} onChange={(e) => setF({ ...f, companyId: e.target.value })}><option value="">—</option>{(companies.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
          </div>
          <label style={{ marginTop: 8 }}>Address<textarea rows={2} value={f.address ?? ''} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
          <div className="row" style={{ marginTop: 8 }}>
            <label className="check-inline"><input type="checkbox" checked={!!f.isDestination} onChange={(e) => setF({ ...f, isDestination: e.target.checked })} />Is destination hub</label>
            <label className="check-inline"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active</label>
            <div className="spacer" />
            <button type="button" onClick={() => setF(null)}>Cancel</button>
            <button className="primary" disabled={act.busy}>Save</button>
          </div>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <input placeholder="Code, name or city" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
          <select value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          <span className="muted">{rows.length} hubs</span>
        </div>
        <div className="table-scroll"><table>
          <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>City</th><th>State</th><th>Airport</th><th>Contact</th><th>Company</th><th>Destination</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map((h) => (
              <tr key={h.id}>
                <td><b>{h.code}</b></td><td>{h.name}</td><td>{h.type ?? ''}</td><td>{h.city ?? ''}</td><td>{h.state ?? ''}</td><td>{h.airportCode ?? ''}</td>
                <td>{[h.phone, h.email].filter(Boolean).join(' · ')}</td><td>{co(h.companyId)}</td><td>{h.isDestination ? 'Yes' : ''}</td>
                <td>{h.active ? <span className="badge DELIVERED">Active</span> : <span className="badge">Inactive</span>}</td>
                <td className="nowrap">{can('hubs:update') && <button className="link" onClick={() => setF({ ...h })}>Edit</button>}<HistoryButton entity="hub" id={h.id} title={`Hub ${h.code}`} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
    </Shell>
  );
}
