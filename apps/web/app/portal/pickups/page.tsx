'use client';

import { FormEvent, useState } from 'react';
import PortalShell from '@/components/PortalShell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, fmt } from '@/lib/api';

const tomorrow = () => { const d = new Date(Date.now() + 86_400_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
const SLOTS = ['10:00 - 13:00', '13:00 - 16:00', '16:00 - 19:00'];
const blank = () => ({ contactName: '', phone: '', line1: '', line2: '', city: '', state: '', pincode: '', pickupDate: tomorrow(), timeSlot: SLOTS[0], pieces: '1', weight: '', remarks: '' });

export default function PortalPickups() {
  const list = useApi<any[]>('/portal/pickups');
  const [f, setF] = useState(blank());
  const [done, setDone] = useState<string | null>(null);
  const act = useAction();
  const set = (k: keyof ReturnType<typeof blank>) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api('/portal/pickups', { body: {
      contactName: f.contactName, phone: f.phone,
      address: { line1: f.line1, line2: f.line2 || undefined, city: f.city, state: f.state || undefined, pincode: f.pincode || undefined },
      pickupDate: f.pickupDate, timeSlot: f.timeSlot, pieces: Number(f.pieces || 1), weight: f.weight ? Number(f.weight) : undefined, remarks: f.remarks || undefined,
    } }));
    if (r) { setDone(r.pickupNo); setF(blank()); await list.reload(); }
  }

  return (
    <PortalShell title="Pickups">
      <h1>Request a pickup</h1>
      {done && <div className="panel" style={{ background: '#e3f4ea', borderColor: '#b7e1c6' }}>Pickup request {done} received. Our team will call before coming.</div>}
      <ErrorBox error={act.error || list.error} />
      <form className="panel" onSubmit={submit}>
        <div className="grid4">
          <label>Contact person *<input value={f.contactName} onChange={set('contactName')} required /></label>
          <label>Phone *<input value={f.phone} onChange={set('phone')} required minLength={5} /></label>
          <label>Pickup date *<input type="date" value={f.pickupDate} min={new Date().toISOString().slice(0, 10)} onChange={set('pickupDate')} required /></label>
          <label>Time slot<select value={f.timeSlot} onChange={set('timeSlot')}>{SLOTS.map((s) => <option key={s}>{s}</option>)}</select></label>
        </div>
        <div style={{ height: 8 }} />
        <div className="grid2">
          <label>Address line 1 *<input value={f.line1} onChange={set('line1')} required /></label>
          <label>Address line 2<input value={f.line2} onChange={set('line2')} /></label>
        </div>
        <div style={{ height: 8 }} />
        <div className="grid4">
          <label>City *<input value={f.city} onChange={set('city')} required /></label>
          <label>State<input value={f.state} onChange={set('state')} /></label>
          <label>Pincode<input value={f.pincode} onChange={set('pincode')} /></label>
          <div className="row">
            <label>Pieces<input type="number" min="1" value={f.pieces} onChange={set('pieces')} style={{ width: 80 }} /></label>
            <label>Approx. kg<input type="number" min="0" step="0.1" value={f.weight} onChange={set('weight')} style={{ width: 90 }} /></label>
          </div>
        </div>
        <div style={{ height: 8 }} />
        <label>Note for the pickup boy<input value={f.remarks} onChange={set('remarks')} placeholder="Gate no., landmark, timing etc." /></label>
        <div className="row" style={{ marginTop: 12 }}><div className="spacer" /><button className="primary" disabled={act.busy}>{act.busy ? 'Sending…' : 'Request pickup'}</button></div>
      </form>
      <div className="panel">
        <h2>My pickup requests</h2>
        <table>
          <thead><tr><th>No.</th><th>Date</th><th>Slot</th><th>Address</th><th className="r">Pcs</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.map((p) => (
              <tr key={p.id}>
                <td>{p.pickupNo}</td><td>{fmt.date(p.pickupDate)}</td><td>{p.timeSlot}</td>
                <td>{[p.address?.line1, p.address?.city].filter(Boolean).join(', ')}</td><td className="r">{p.pieces}</td>
                <td><Badge value={p.status} />{p.statusReason ? <span className="muted"> {p.statusReason}</span> : null}</td>
              </tr>
            ))}
            {list.data && !list.data.length && <tr><td colSpan={6} className="muted">No pickup requests yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </PortalShell>
  );
}
