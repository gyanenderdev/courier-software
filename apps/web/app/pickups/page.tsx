'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const todayStr = () => new Date().toISOString().slice(0, 10);
const blank = { customerId: '', hubId: '', contactName: '', phone: '', line1: '', city: '', pincode: '', pickupDate: todayStr(), timeSlot: '', pieces: '1', weight: '', remarks: '', priority: false, tokenNo: '', commitId: '', poNumber: '', estimateNo: '', serviceCode: '' };
type Box = { length: string; breadth: string; height: string; weight: string; count: string };
const blankBox = (): Box => ({ length: '', breadth: '', height: '', weight: '', count: '1' });
const EXTRAS = [['tokenNo', 'Token no.'], ['commitId', 'Commit ID'], ['poNumber', 'PO no.'], ['estimateNo', 'Estimate no.']] as const;

export default function Pickups() {
  const router = useRouter();
  const [flt, setFlt] = useState({ status: '', from: '', to: '', q: '', priority: '' });
  const status = flt.status;
  const list = useApi<any[]>(`/pickups?${new URLSearchParams(Object.entries(flt).filter(([, v]) => v))}`);
  const services = useApi<any[]>('/services');
  const sheets = useApi<any[]>('/pickup-sheets');
  const manager = can('pickup:create');
  const customers = useApi<{ items: any[] }>(manager ? '/customers?pageSize=500&active=true' : null);
  const hubs = useApi<any[]>(manager ? '/hubs' : null);
  const staff = useApi<any[]>(manager ? '/staff' : null);
  const [f, setF] = useState(blank);
  const [picked, setPicked] = useState<string[]>([]);
  const [sheet, setSheet] = useState({ assignedToId: '', date: todayStr(), routeName: '', routeCode: '', vehicleNo: '', vehicleDetail: '', driverName: '', controllerId: '', remarks: '' });
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const boxPcs = boxes.reduce((n, b) => n + (Number(b.count) || 0), 0);
  const boxWt = Math.round(boxes.reduce((t, b) => t + (Number(b.weight) || 0) * (Number(b.count) || 0), 0) * 1000) / 1000;
  const setBox = (i: number, k: keyof Box, v: string) => setBoxes(boxes.map((b, j) => (j === i ? { ...b, [k]: v } : b)));

  function edit(p: any) {
    setEditId(p.id);
    setF({
      customerId: p.customerId, hubId: p.hubId, contactName: p.contactName, phone: p.phone, line1: p.address.line1, city: p.address.city, pincode: p.address.pincode ?? '',
      pickupDate: p.pickupDate.slice(0, 10), timeSlot: p.timeSlot ?? '', pieces: String(p.pieces), weight: p.weight != null ? String(Number(p.weight)) : '', remarks: p.remarks ?? '', priority: p.priority,
      tokenNo: p.tokenNo ?? '', commitId: p.commitId ?? '', poNumber: p.poNumber ?? '', estimateNo: p.estimateNo ?? '', serviceCode: p.serviceCode ?? '',
    });
    setBoxes(((p.boxes as any[]) ?? []).map((b) => ({ length: String(b.length), breadth: String(b.breadth), height: String(b.height), weight: String(b.weight), count: String(b.count) })));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function reset(keep = true) {
    setEditId(null);
    setBoxes([]);
    setF(keep ? { ...blank, customerId: f.customerId, hubId: f.hubId } : blank);
  }
  const act = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const body = {
      customerId: f.customerId, hubId: f.hubId, contactName: f.contactName, phone: f.phone,
      address: { line1: f.line1, city: f.city, pincode: f.pincode || undefined },
      pickupDate: f.pickupDate, timeSlot: f.timeSlot || undefined, pieces: Number(f.pieces || 1),
      weight: f.weight ? Number(f.weight) : undefined, remarks: f.remarks || undefined, priority: f.priority,
      ...Object.fromEntries(['tokenNo', 'commitId', 'poNumber', 'estimateNo', 'serviceCode'].map((k) => [k, (f as any)[k] || undefined])),
      boxes: boxes.filter((b) => Number(b.weight) || Number(b.length)).map((b) => ({ length: Number(b.length) || 0, breadth: Number(b.breadth) || 0, height: Number(b.height) || 0, weight: Number(b.weight) || 0, count: Number(b.count) || 1 })),
    };
    const { customerId, ...upd } = body;
    const ok = editId ? await act.run(() => api(`/pickups/${editId}`, { method: 'PATCH', body: upd })) : await act.run(() => api('/pickups', { body }));
    if (ok) {
      reset();
      await list.reload();
    }
  }

  const selectable = (list.data ?? []).filter((p) => ['PENDING', 'FAILED'].includes(p.status));
  const hubOfPicked = selectable.find((p) => p.id === picked[0])?.hubId;

  async function makeSheet() {
    const r = await act.run(() => api('/pickup-sheets', { body: { hubId: hubOfPicked, pickupIds: picked, ...Object.fromEntries(Object.entries(sheet).filter(([, v]) => v)) } }));
    if (r) router.push(`/pickups/sheets/${r.id}`);
  }

  return (
    <Shell title="Pickups">
      <h1>Pickups</h1>
      <ErrorBox error={act.error || list.error} />
      {manager && (
        <form className="panel" onSubmit={create}>
          <h2>{editId ? 'Edit pickup request' : 'New pickup request'}</h2>
          <div className="grid4">
            <label>Customer<select value={f.customerId} onChange={(e) => {
              const c = customers.data?.items.find((x) => x.id === e.target.value);
              setF({ ...f, customerId: e.target.value, contactName: f.contactName || c?.contactPerson || '', phone: f.phone || c?.phone || '', line1: f.line1 || c?.address || '', city: f.city || c?.city || '', pincode: f.pincode || c?.pincode || '' });
            }} required disabled={!!editId}><option value="">Select…</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
            <label>Hub<select value={f.hubId} onChange={(e) => setF({ ...f, hubId: e.target.value })} required><option value="">Select…</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
            <label>Pickup date<input type="date" value={f.pickupDate} onChange={(e) => setF({ ...f, pickupDate: e.target.value })} required /></label>
            <label>Time slot<input value={f.timeSlot} onChange={(e) => setF({ ...f, timeSlot: e.target.value })} placeholder="2-5 PM" /></label>
            <label>Contact name<input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} required /></label>
            <label>Phone<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required minLength={5} /></label>
            <label>Address<input value={f.line1} onChange={(e) => setF({ ...f, line1: e.target.value })} required /></label>
            <label>City<input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} required /></label>
            <label>Pincode<input value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value })} /></label>
            <label>Pieces<input type="number" min="1" value={boxes.length ? String(boxPcs) : f.pieces} disabled={!!boxes.length} onChange={(e) => setF({ ...f, pieces: e.target.value })} /></label>
            <label>Approx. weight (kg)<input type="number" min="0" step="0.1" value={f.weight} placeholder={boxes.length ? String(boxWt) : ''} onChange={(e) => setF({ ...f, weight: e.target.value })} /></label>
            <label>Service<select value={f.serviceCode} onChange={(e) => setF({ ...f, serviceCode: e.target.value })}><option value="">–</option>{services.data?.map((x) => <option key={x.id} value={x.code}>{x.code} · {x.name}</option>)}</select></label>
            {EXTRAS.map(([k, label]) => <label key={k}>{label}<input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
            <label>Remarks<input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></label>
          </div>
          <div className="pu-boxes">
            <div className="row"><b>Dimensions</b><span className="muted">{boxes.length ? `${boxPcs} pcs · ${boxWt} kg` : 'optional: L × B × H (cm), weight per box'}</span><div className="spacer" /><button type="button" onClick={() => setBoxes([...boxes, blankBox()])}>+ Add box</button></div>
            {boxes.map((b, i) => (
              <div className="row pu-box" key={i}>
                {(['length', 'breadth', 'height', 'weight', 'count'] as const).map((k) => (
                  <label key={k}>{k === 'count' ? 'Boxes' : k === 'weight' ? 'Wt (kg)' : k[0].toUpperCase() + k.slice(1)}<input type="number" min="0" step={k === 'count' ? '1' : '0.1'} value={b[k]} onChange={(e) => setBox(i, k, e.target.value)} /></label>
                ))}
                <button type="button" className="link" onClick={() => setBoxes(boxes.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6, color: 'var(--text)' }}><input type="checkbox" checked={f.priority} onChange={(e) => setF({ ...f, priority: e.target.checked })} /> Priority</label>
            <div className="spacer" />
            {editId && <button type="button" onClick={() => reset()}>Cancel edit</button>}
            <button className="primary" disabled={act.busy}>{editId ? 'Update pickup' : 'Save pickup'}</button>
          </div>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          <label>Status<select value={status} onChange={(e) => { setFlt({ ...flt, status: e.target.value }); setPicked([]); }}>{['', 'PENDING', 'ASSIGNED', 'PICKED', 'FAILED', 'CANCELLED'].map((s) => <option key={s} value={s}>{s || 'All'}</option>)}</select></label>
          <label>From<input type="date" value={flt.from} onChange={(e) => setFlt({ ...flt, from: e.target.value })} /></label>
          <label>To<input type="date" value={flt.to} onChange={(e) => setFlt({ ...flt, to: e.target.value })} /></label>
          <label>Search<input placeholder="Pickup / token / PO / contact" value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} /></label>
          <label>Priority<select value={flt.priority} onChange={(e) => setFlt({ ...flt, priority: e.target.value })}><option value="">All</option><option value="true">Priority only</option></select></label>
          <div className="spacer" />
        </div>
        <div className="row" style={{ marginBottom: 10 }}>
          {manager && picked.length > 0 && (
            <>
              <span className="muted">{picked.length} selected</span>
              <label>Assign to<select value={sheet.assignedToId} onChange={(e) => setSheet({ ...sheet, assignedToId: e.target.value })}><option value="">Select…</option>{staff.data?.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role.name})</option>)}</select></label>
              <label>Date<input type="date" value={sheet.date} onChange={(e) => setSheet({ ...sheet, date: e.target.value })} /></label>
              <label>Route<input value={sheet.routeName} onChange={(e) => setSheet({ ...sheet, routeName: e.target.value })} /></label>
              <label>Route code<input value={sheet.routeCode} onChange={(e) => setSheet({ ...sheet, routeCode: e.target.value.toUpperCase() })} /></label>
              <label>Vehicle no.<input value={sheet.vehicleNo} onChange={(e) => setSheet({ ...sheet, vehicleNo: e.target.value })} /></label>
              <label>Vehicle detail<input value={sheet.vehicleDetail} onChange={(e) => setSheet({ ...sheet, vehicleDetail: e.target.value })} placeholder="Tata Ace, white" /></label>
              <label>Pickup driver<input value={sheet.driverName} onChange={(e) => setSheet({ ...sheet, driverName: e.target.value })} /></label>
              <label>Controller<select value={sheet.controllerId} onChange={(e) => setSheet({ ...sheet, controllerId: e.target.value })}><option value="">–</option>{staff.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
              <label>Remarks<input value={sheet.remarks} onChange={(e) => setSheet({ ...sheet, remarks: e.target.value })} /></label>
              <button className="primary" disabled={act.busy || !sheet.assignedToId} onClick={makeSheet}>Make pickup sheet</button>
            </>
          )}
        </div>
        <table>
          <thead><tr>{manager && <th></th>}<th>Pickup</th><th>Date</th><th>Customer</th><th>Contact</th><th>Address</th><th>Token / PO</th><th className="r">Pcs</th><th className="r">Wt</th><th>Hub</th><th>Sheet</th><th>Status</th>{manager && <th></th>}</tr></thead>
          <tbody>
            {list.data?.map((p) => {
              const pickable = selectable.includes(p) && (!hubOfPicked || hubOfPicked === p.hubId);
              return (
                <tr key={p.id}>
                  {manager && <td><input type="checkbox" disabled={!pickable} checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} /></td>}
                  <td>{p.pickupNo}{p.priority && <span className="badge ON_HOLD" style={{ marginLeft: 6 }}>Priority</span>}</td>
                  <td>{fmt.date(p.pickupDate)} {p.timeSlot}</td>
                  <td>{p.customer.name}</td><td>{p.contactName}<br /><span className="muted">{p.phone}</span></td>
                  <td>{p.address.line1}, {p.address.city}</td>
                  <td>{[p.tokenNo, p.poNumber].filter(Boolean).join(' / ')}</td>
                  <td className="r">{p.pieces}</td><td className="r">{p.weight != null ? Number(p.weight) : ''}</td><td>{p.hub.code}</td>
                  <td>{p.pickupSheet ? `${p.pickupSheet.sheetNo} · ${p.pickupSheet.assignedTo.name}` : ''}</td>
                  <td><Badge value={p.status} />{p.statusReason && <div className="muted">{p.statusReason}</div>}</td>
                  {manager && <td>{['PENDING', 'FAILED'].includes(p.status) && can('pickup:update') && <button className="link" onClick={() => edit(p)}>Edit</button>}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <h2>Pickup sheets</h2>
        <table>
          <thead><tr><th>Sheet</th><th>Date</th><th>Hub</th><th>Assigned to</th><th>Route</th><th>Vehicle</th><th className="r">Pickups</th><th>Status</th></tr></thead>
          <tbody>{sheets.data?.map((s) => <tr key={s.id}><td><Link href={`/pickups/sheets/${s.id}`}>{s.sheetNo}</Link></td><td>{fmt.date(s.date)}</td><td>{s.hub.code}</td><td>{s.assignedTo.name}</td><td>{s.routeName ?? ''}</td><td>{s.vehicleNo ?? ''}</td><td className="r">{s._count.pickups}</td><td>{s.closed ? 'Closed' : 'Open'}</td></tr>)}</tbody>
        </table>
      </div>
    </Shell>
  );
}
