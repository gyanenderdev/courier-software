'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

/** ITD Manifest > Master Tracking Event: one event on a MAWB / master no., added to all its AWBs. */
export default function MasterEvents() {
  const [term, setTerm] = useState('');
  const [masterNo, setMasterNo] = useState('');
  const data = useApi<any>(masterNo ? `/master-events?masterNo=${encodeURIComponent(masterNo)}` : null);
  const act = useAction();
  const [f, setF] = useState({ eventAt: nowLocal(), description: '', location: '' });
  const d = data.data;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const r = await act.run(() => api('/master-events', { body: { masterNo, eventAt: new Date(f.eventAt).toISOString(), description: f.description, location: f.location || undefined } }));
    if (r) { setF({ eventAt: nowLocal(), description: '', location: '' }); void data.reload(); }
  };
  const remove = async (id: string) => { if (confirm('Remove this event from every AWB on the master?') && (await act.run(() => api(`/master-events/${id}`, { method: 'DELETE' })))) void data.reload(); };

  return (
    <Shell title="Master tracking events">
      <h1>Master tracking events</h1>
      <form className="panel row compact" onSubmit={(e) => { e.preventDefault(); setMasterNo(term.trim().toUpperCase()); }}>
        <label style={{ minWidth: 260 }}>Master / MAWB no.<input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="e.g. 176-12345675" required /></label>
        <button className="primary">Search</button>
        <span className="muted">An event added here goes on every AWB of that master (AWB MAWB no. or its manifest's MAWB).</span>
      </form>
      <ErrorBox error={data.error || act.error} />
      {d && (
        <div className="fr" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div className="panel">
            <h2>Events on {d.masterNo}</h2>
            {can('tracking:create') && (
              <form className="row" onSubmit={add} style={{ marginBottom: 10 }}>
                <label>Event date & time<input type="datetime-local" value={f.eventAt} onChange={(e) => setF({ ...f, eventAt: e.target.value })} required /></label>
                <label style={{ flex: 1, minWidth: 200 }}>Event description<input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required minLength={2} maxLength={300} placeholder="Arrived at destination airport" /></label>
                <label>Location<input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} style={{ width: 120 }} /></label>
                <button className="primary" disabled={act.busy || !d.awbs.length}>Submit</button>
              </form>
            )}
            <table className="dense">
              <thead><tr><th>Event date/time</th><th>Description</th><th>Location</th><th className="r">AWBs</th><th>Added</th><th></th></tr></thead>
              <tbody>
                {d.events.map((e: any) => (
                  <tr key={e.id}><td>{fmt.dateTime(e.eventAt)}</td><td>{e.description}</td><td>{e.location ?? ''}</td><td className="r">{e.awbCount}</td><td>{fmt.dateTime(e.createdAt)}</td><td>{can('tracking:delete') && <button className="link danger" onClick={() => remove(e.id)}>Remove</button>}</td></tr>
                ))}
                {!d.events.length && <tr><td colSpan={6} className="muted">No events yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="panel">
            <h2>{d.awbs.length} AWBs on this master</h2>
            {!!d.manifests.length && <div className="muted" style={{ marginBottom: 6 }}>Manifests: {d.manifests.map((m: any) => <Link key={m.id} href={`/manifests/${m.id}`} style={{ marginRight: 8 }}>{m.manifestNo}{m.flightNo ? ` (${m.flightNo})` : ''}</Link>)}</div>}
            <div className="table-scroll" style={{ maxHeight: 480 }}>
              <table className="dense">
                <thead><tr><th>AWB</th><th>Destination</th><th>Status</th></tr></thead>
                <tbody>{d.awbs.map((s: any) => <tr key={s.id}><td><Link href={`/shipments/${s.id}`}>{s.awbNo}</Link></td><td>{s.destCountry}</td><td><Badge value={s.status} /></td></tr>)}
                  {!d.awbs.length && <tr><td colSpan={3} className="muted">No AWBs carry this master no.</td></tr>}</tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}
