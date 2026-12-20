'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const todayStr = () => new Date().toISOString().slice(0, 10);
const blank = { customerId: '', hubId: '', contactName: '', phone: '', line1: '', city: '', pincode: '', pickupDate: todayStr(), timeSlot: '', pieces: '1', weight: '', remarks: '', priority: false };

export default function Pickups() {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const list = useApi<any[]>(`/pickups${status ? `?status=${status}` : ''}`);
  const sheets = useApi<any[]>('/pickup-sheets');
  const manager = can('pickup:create');
  const customers = useApi<{ items: any[] }>(manager ? '/customers?pageSize=500&active=true' : null);
  const hubs = useApi<any[]>(manager ? '/hubs' : null);
  const staff = useApi<any[]>(manager ? '/staff' : null);
  const [f, setF] = useState(blank);
  const [picked, setPicked] = useState<string[]>([]);
  const [sheet, setSheet] = useState({ assignedToId: '', date: todayStr() });
  const act = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const body = {
      customerId: f.customerId, hubId: f.hubId, contactName: f.contactName, phone: f.phone,
      address: { line1: f.line1, city: f.city, pincode: f.pincode || undefined },
      pickupDate: f.pickupDate, timeSlot: f.timeSlot || undefined, pieces: Number(f.pieces || 1),
      weight: f.weight ? Number(f.weight) : undefined, remarks: f.remarks || undefined, priority: f.priority,
    };
    if (await act.run(() => api('/pickups', { body }))) {
      setF({ ...blank, customerId: f.customerId, hubId: f.hubId });
      await list.reload();
    }
  }

  const selectable = (list.data ?? []).filter((p) => ['PENDING', 'FAILED'].includes(p.status));
  const hubOfPicked = selectable.find((p) => p.id === picked[0])?.hubId;

  async function makeSheet() {
    const r = await act.run(() => api('/pickup-sheets', { body: { hubId: hubOfPicked, assignedToId: sheet.assignedToId, date: sheet.date, pickupIds: picked } }));
    if (r) router.push(`/pickups/sheets/${r.id}`);
  }

  return (
    <Shell title="Pickups">
      <h1>Pickups</h1>
      <ErrorBox error={act.error || list.error} />
      {manager && (
        <form className="panel" onSubmit={create}>
          <h2>New pickup request</h2>
          <div className="grid4">
            <label>Customer<select value={f.customerId} onChange={(e) => {
              const c = customers.data?.items.find((x) => x.id === e.target.value);
              setF({ ...f, customerId: e.target.value, contactName: f.contactName || c?.contactPerson || '', phone: f.phone || c?.phone || '', line1: f.line1 || c?.address || '', city: f.city || c?.city || '', pincode: f.pincode || c?.pincode || '' });
            }} required><option value="">Select…</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
            <label>Hub<select value={f.hubId} onChange={(e) => setF({ ...f, hubId: e.target.value })} required><option value="">Select…</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
            <label>Pickup date<input type="date" value={f.pickupDate} onChange={(e) => setF({ ...f, pickupDate: e.target.value })} required /></label>
            <label>Time slot<input value={f.timeSlot} onChange={(e) => setF({ ...f, timeSlot: e.target.value })} placeholder="2-5 PM" /></label>
            <label>Contact name<input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} required /></label>
            <label>Phone<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required minLength={5} /></label>
            <label>Address<input value={f.line1} onChange={(e) => setF({ ...f, line1: e.target.value })} required /></label>
            <label>City<input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} required /></label>
            <label>Pincode<input value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value })} /></label>
            <label>Pieces<input type="number" min="1" value={f.pieces} onChange={(e) => setF({ ...f, pieces: e.target.value })} /></label>
            <label>Approx. weight (kg)<input type="number" min="0" step="0.1" value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} /></label>
            <label>Remarks<input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></label>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6, color: 'var(--text)' }}><input type="checkbox" checked={f.priority} onChange={(e) => setF({ ...f, priority: e.target.checked })} /> Priority</label>
            <div className="spacer" />
            <button className="primary" disabled={act.busy}>Save pickup</button>
          </div>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          <label>Status<select value={status} onChange={(e) => { setStatus(e.target.value); setPicked([]); }}>{['', 'PENDING', 'ASSIGNED', 'PICKED', 'FAILED', 'CANCELLED'].map((s) => <option key={s} value={s}>{s || 'All'}</option>)}</select></label>
          <div className="spacer" />
          {manager && picked.length > 0 && (
            <>
              <span className="muted">{picked.length} selected</span>
              <label>Assign to<select value={sheet.assignedToId} onChange={(e) => setSheet({ ...sheet, assignedToId: e.target.value })}><option value="">Select…</option>{staff.data?.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role.name})</option>)}</select></label>
              <label>Date<input type="date" value={sheet.date} onChange={(e) => setSheet({ ...sheet, date: e.target.value })} /></label>
              <button className="primary" disabled={act.busy || !sheet.assignedToId} onClick={makeSheet}>Make pickup sheet</button>
            </>
          )}
        </div>
        <table>
          <thead><tr>{manager && <th></th>}<th>Pickup</th><th>Date</th><th>Customer</th><th>Contact</th><th>Address</th><th className="r">Pcs</th><th>Hub</th><th>Sheet</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.map((p) => {
              const can = selectable.includes(p) && (!hubOfPicked || hubOfPicked === p.hubId);
              return (
                <tr key={p.id}>
                  {manager && <td><input type="checkbox" disabled={!can} checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} /></td>}
                  <td>{p.pickupNo}{p.priority && <span className="badge ON_HOLD" style={{ marginLeft: 6 }}>Priority</span>}</td>
                  <td>{fmt.date(p.pickupDate)} {p.timeSlot}</td>
                  <td>{p.customer.name}</td><td>{p.contactName}<br /><span className="muted">{p.phone}</span></td>
                  <td>{p.address.line1}, {p.address.city}</td><td className="r">{p.pieces}</td><td>{p.hub.code}</td>
                  <td>{p.pickupSheet ? `${p.pickupSheet.sheetNo} · ${p.pickupSheet.assignedTo.name}` : ''}</td>
                  <td><Badge value={p.status} />{p.statusReason && <div className="muted">{p.statusReason}</div>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <h2>Pickup sheets</h2>
        <table>
          <thead><tr><th>Sheet</th><th>Date</th><th>Hub</th><th>Assigned to</th><th className="r">Pickups</th><th>Status</th></tr></thead>
          <tbody>{sheets.data?.map((s) => <tr key={s.id}><td><Link href={`/pickups/sheets/${s.id}`}>{s.sheetNo}</Link></td><td>{fmt.date(s.date)}</td><td>{s.hub.code}</td><td>{s.assignedTo.name}</td><td className="r">{s._count.pickups}</td><td>{s.closed ? 'Closed' : 'Open'}</td></tr>)}</tbody>
        </table>
      </div>
    </Shell>
  );
}
