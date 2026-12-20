'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

type Pin = { id: string; country: string; pincode: string; city: string; state: string | null; hubCode: string | null; oda: boolean; serviceable: boolean; code: string | null; district: string | null; brandingPickup: boolean; brandingDelivery: boolean; zoneCodes: string | null };
const blank = { country: 'IN', pincode: '', city: '', state: '', hubCode: '', oda: false, serviceable: true, code: '', district: '', brandingPickup: false, brandingDelivery: false, zoneCodes: '' };

/** Pincode master: city / state / hub autofill on the booking form, ODA and not-serviceable pincodes. */
export default function Pincodes() {
  const [q, setQ] = useState('');
  const [oda, setOda] = useState('');
  const list = useApi<Pin[]>(`/pincodes?${new URLSearchParams({ ...(q ? { q } : {}), ...(oda ? { oda } : {}) })}`);
  const act = useAction();
  const [f, setF] = useState(blank);
  const [csv, setCsv] = useState('');
  const [res, setRes] = useState<any>(null);
  const edit = can('hubs:update');

  async function save(e: FormEvent) {
    e.preventDefault();
    if (await act.run(() => api('/pincodes', { method: 'PUT', body: { ...f, state: f.state || null, hubCode: f.hubCode || null, code: f.code || null, district: f.district || null, zoneCodes: f.zoneCodes || null } }))) {
      setF(blank);
      await list.reload();
    }
  }
  async function importCsv() {
    const r = await act.run(() => api('/pincodes/import', { body: { csv } }));
    if (r) {
      setRes(r);
      await list.reload();
    }
  }

  return (
    <Shell title="Pincodes">
      <h1>Pincode master</h1>
      <ErrorBox error={act.error || list.error} />
      {edit && (
        <div className="grid2">
          <form className="panel" onSubmit={save}>
            <h2>Add / change a pincode</h2>
            <div className="grid3">
              <label>Country<input maxLength={2} value={f.country} onChange={(e) => setF({ ...f, country: e.target.value.toUpperCase() })} /></label>
              <label>Pincode<input required value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value })} /></label>
              <label>City<input required value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
              <label>State<input value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} /></label>
              <label>Hub code<input value={f.hubCode} onChange={(e) => setF({ ...f, hubCode: e.target.value.toUpperCase() })} /></label>
              <label>Code<input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></label>
              <label>District<input value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} /></label>
              <label>Zones<input placeholder="zone codes, comma separated" value={f.zoneCodes} onChange={(e) => setF({ ...f, zoneCodes: e.target.value.toUpperCase() })} /></label>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <label style={{ flexDirection: 'row', gap: 6 }}><input type="checkbox" checked={f.oda} onChange={(e) => setF({ ...f, oda: e.target.checked })} />Out of delivery area (ODA)</label>
              <label style={{ flexDirection: 'row', gap: 6 }}><input type="checkbox" checked={f.serviceable} onChange={(e) => setF({ ...f, serviceable: e.target.checked })} />Serviceable</label>
              <label style={{ flexDirection: 'row', gap: 6 }}><input type="checkbox" checked={f.brandingPickup} onChange={(e) => setF({ ...f, brandingPickup: e.target.checked })} />Branding pickup available</label>
              <label style={{ flexDirection: 'row', gap: 6 }}><input type="checkbox" checked={f.brandingDelivery} onChange={(e) => setF({ ...f, brandingDelivery: e.target.checked })} />Branding delivery available</label>
              <div className="spacer" />
              <button className="primary" disabled={act.busy}>Save</button>
            </div>
          </form>
          <div className="panel">
            <h2>Import CSV</h2>
            <p className="muted" style={{ marginTop: 0 }}>Columns: pincode, city, state, hub, oda (yes/no), serviceable (yes/no), country (default IN).</p>
            <input type="file" accept=".csv,text/csv" onChange={async (e) => { const x = e.target.files?.[0]; if (x) setCsv(await x.text()); }} />
            <div className="row" style={{ marginTop: 8 }}>
              <span className="muted">{csv ? `${csv.split('\n').length - 1} rows ready` : ''}</span>
              <div className="spacer" />
              <button disabled={!csv || act.busy} onClick={importCsv}>Import</button>
            </div>
            {res && <p>{res.saved} of {res.rows} saved{res.errors.length ? `, ${res.errors.length} with errors (first: row ${res.errors[0].row} ${res.errors[0].error})` : ''}.</p>}
          </div>
        </div>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <input placeholder="Pincode or city" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
          <select value={oda} onChange={(e) => setOda(e.target.value)}><option value="">All</option><option value="true">ODA only</option><option value="false">Not ODA</option></select>
          <span className="muted">{list.data?.length ?? 0} shown (max 200)</span>
        </div>
        <table>
          <thead><tr><th>Country</th><th>Pincode</th><th>City</th><th>State</th><th>District</th><th>Hub</th><th>Zones</th><th>ODA</th><th>Serviceable</th><th>Branding</th><th /></tr></thead>
          <tbody>
            {(list.data ?? []).map((p) => (
              <tr key={p.id}>
                <td>{p.country}</td><td><b>{p.pincode}</b></td><td>{p.city}</td><td>{p.state ?? ''}</td><td>{p.district ?? ''}</td><td>{p.hubCode ?? ''}</td><td>{p.zoneCodes ?? ''}</td>
                <td>{p.oda ? <span className="badge ON_HOLD">ODA</span> : '–'}</td><td>{p.serviceable ? 'Yes' : <span className="neg">No</span>}</td><td>{[p.brandingPickup && 'Pickup', p.brandingDelivery && 'Delivery'].filter(Boolean).join(', ') || '–'}</td>
                <td>{edit && <button className="link" onClick={() => setF({ country: p.country, pincode: p.pincode, city: p.city, state: p.state ?? '', hubCode: p.hubCode ?? '', oda: p.oda, serviceable: p.serviceable, code: p.code ?? '', district: p.district ?? '', brandingPickup: p.brandingPickup, brandingDelivery: p.brandingDelivery, zoneCodes: p.zoneCodes ?? '' })}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
