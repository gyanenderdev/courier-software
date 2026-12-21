'use client';

import { FormEvent, useState } from 'react';
import PartySettings from '@/components/PartySettings';
import HistoryButton from '@/components/History';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function VendorsServices() {
  const vendors = useApi<any[]>('/vendors');
  const carriers = useApi<any[]>('/carriers');
  const zones = useApi<any[]>('/zones');
  const [v, setV] = useState({ code: '', name: '', carrierCode: 'manual' });
  const [s, setS] = useState({ code: '', name: '', vendorId: '', carrierServiceCode: '', credentialProfile: '', volumetricDivisor: '5000', weightRounding: '0.5' });
  const [fuel, setFuel] = useState({ vendorId: '', percent: '', effectiveFrom: new Date().toISOString().slice(0, 10) });
  const [z, setZ] = useState({ code: '', name: '', countries: '' });
  const act = useAction();
  const [open, setOpen] = useState<{ kind: 'service' | 'vendor'; id: string; title: string } | null>(null);

  const submit = (fn: () => Promise<unknown>) => async (e: FormEvent) => {
    e.preventDefault();
    if ((await act.run(fn)) !== undefined) {
      await vendors.reload();
      await zones.reload();
    }
  };

  return (
    <Shell title="Vendors & services">
      <div className="row"><h1 style={{ margin: 0 }}>Vendors, services & zones</h1><div className="spacer" /><a href="/api-mapping">API mapping &amp; credentials status →</a></div>
      <ErrorBox error={act.error || vendors.error} />
      {open && <PartySettings key={open.kind + open.id} {...open} onClose={() => setOpen(null)} />}
      {vendors.data?.map((vd) => (
        <div className="panel" key={vd.id}>
          <div className="row"><h2 style={{ margin: 0 }}>{vd.name} <span className="muted">({vd.code} · adapter: {vd.carrierCode})</span></h2><div className="spacer" /><button className="link" onClick={() => setOpen({ kind: 'vendor', id: vd.id, title: `Vendor ${vd.code} · settings` })}>Vendor settings</button><HistoryButton entity="vendor" id={vd.id} title={`Vendor ${vd.code}`} /></div>
          <table>
            <thead><tr><th>Service</th><th>Name</th><th>Carrier code</th><th>Credential profile</th><th className="r">Vol. divisor</th><th className="r">Rounding</th><th>Auto-book</th><th>Active</th><th></th></tr></thead>
            <tbody>{vd.services.map((sv: any) => <tr key={sv.id}><td>{sv.code}</td><td>{sv.name}</td><td>{sv.carrierServiceCode}</td><td>{sv.credentialProfile ? `CARRIER_${sv.credentialProfile}_*` : '–'}</td><td className="r">{sv.volumetricDivisor}</td><td className="r">{Number(sv.weightRounding)}</td><td>{sv.autoBook ? 'Yes' : 'No'}</td><td>{sv.active ? 'Yes' : 'No'}</td><td className="nowrap"><button className="link" onClick={() => setOpen({ kind: 'service', id: sv.id, title: `Service ${sv.code} · settings` })}>Settings</button><HistoryButton entity="service" id={sv.id} title={`Service ${sv.code}`} /></td></tr>)}</tbody>
          </table>
        </div>
      ))}
      {can('vendors:create') && (
        <div className="grid2">
          <form className="panel" onSubmit={submit(() => api('/vendors', { body: v }))}>
            <h2>Add vendor</h2>
            <div className="grid3">
              <label>Code<input value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} required /></label>
              <label>Name<input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required /></label>
              <label>Carrier adapter<select value={v.carrierCode} onChange={(e) => setV({ ...v, carrierCode: e.target.value })}>{carriers.data?.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
            </div>
            <button className="primary" style={{ marginTop: 10 }} disabled={act.busy}>Add vendor</button>
          </form>
          <form className="panel" onSubmit={submit(() => api('/vendors/fuel', { body: { ...fuel, percent: Number(fuel.percent) } }))}>
            <h2>Fuel surcharge</h2>
            <div className="grid3">
              <label>Vendor<select value={fuel.vendorId} onChange={(e) => setFuel({ ...fuel, vendorId: e.target.value })} required><option value="">Select…</option>{vendors.data?.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</select></label>
              <label>FSC %<input type="number" min="0" max="100" step="0.01" value={fuel.percent} onChange={(e) => setFuel({ ...fuel, percent: e.target.value })} required /></label>
              <label>From<input type="date" value={fuel.effectiveFrom} onChange={(e) => setFuel({ ...fuel, effectiveFrom: e.target.value })} required /></label>
            </div>
            <button className="primary" style={{ marginTop: 10 }} disabled={act.busy}>Save FSC</button>
          </form>
        </div>
      )}
      {can('services:create') && (
        <form className="panel" onSubmit={submit(() => api('/services', { body: { ...s, volumetricDivisor: Number(s.volumetricDivisor), weightRounding: Number(s.weightRounding), credentialProfile: s.credentialProfile || null } }))}>
          <h2>Add service</h2>
          <div className="grid4">
            <label>Code<input value={s.code} onChange={(e) => setS({ ...s, code: e.target.value })} required /></label>
            <label>Name<input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} required /></label>
            <label>Vendor<select value={s.vendorId} onChange={(e) => setS({ ...s, vendorId: e.target.value })} required><option value="">Select…</option>{vendors.data?.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</select></label>
            <label>Carrier product code<input value={s.carrierServiceCode} onChange={(e) => setS({ ...s, carrierServiceCode: e.target.value })} /></label>
            <label>Credential profile (e.g. HPL)<input value={s.credentialProfile} onChange={(e) => setS({ ...s, credentialProfile: e.target.value.toUpperCase() })} /></label>
            <label>Volumetric divisor<input type="number" value={s.volumetricDivisor} onChange={(e) => setS({ ...s, volumetricDivisor: e.target.value })} /></label>
            <label>Weight rounding (kg)<input type="number" step="0.001" value={s.weightRounding} onChange={(e) => setS({ ...s, weightRounding: e.target.value })} /></label>
          </div>
          <p className="muted">API passwords are never stored here. Put them in the server's .env as CARRIER_&lt;PROFILE&gt;_USERNAME / _PASSWORD.</p>
          <button className="primary" disabled={act.busy}>Add service</button>
        </form>
      )}
      <div className="panel">
        <h2>Zones</h2>
        <table>
          <thead><tr><th>Code</th><th>Name</th><th>Countries</th><th></th></tr></thead>
          <tbody>{zones.data?.map((zn) => <tr key={zn.id}><td>{zn.code}</td><td>{zn.name}</td><td>{zn.countries.map((c: any) => c.countryCode).join(', ')}</td><td><HistoryButton entity="zone" id={zn.id} title={`Zone ${zn.code}`} /></td></tr>)}</tbody>
        </table>
        {can('zones:create') && (
          <form className="row" style={{ marginTop: 12 }} onSubmit={submit(() => api('/zones', { body: { code: z.code, name: z.name, countries: z.countries.split(/[\s,]+/).filter(Boolean) } }))}>
            <label>Code<input value={z.code} onChange={(e) => setZ({ ...z, code: e.target.value })} required /></label>
            <label>Name<input value={z.name} onChange={(e) => setZ({ ...z, name: e.target.value })} required /></label>
            <label>Countries (ISO, comma separated)<input value={z.countries} onChange={(e) => setZ({ ...z, countries: e.target.value.toUpperCase() })} placeholder="GB, IE" /></label>
            <button disabled={act.busy}>Add zone</button>
          </form>
        )}
      </div>
    </Shell>
  );
}
