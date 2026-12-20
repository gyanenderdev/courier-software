'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';

const blank = { hubId: '', vendorId: '', mode: 'AIR', flightNo: '', airline: '', mawbNo: '', runNo: '', vehicleNo: '', lineHaulVendorId: '', destHubId: '', cdNo: '' };
const noFilter = { q: '', awbNo: '', status: '', hubId: '', vendorId: '', lineHaulVendorId: '', from: '', to: '' };

export default function Manifests() {
  const router = useRouter();
  const [flt, setFlt] = useState(noFilter);
  const [applied, setApplied] = useState(noFilter);
  const qs = new URLSearchParams(Object.entries(applied).filter(([, v]) => v)).toString();
  const list = useApi<any[]>(`/manifests?${qs}`);
  const hubs = useApi<any[]>('/hubs');
  const vendors = useApi<any[]>('/vendors');
  const flights = useApi<{ items: any[] }>('/masters/flight?pageSize=200');
  const [f, setF] = useState(blank);
  const act = useAction();
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const fs = (k: keyof typeof noFilter) => (e: { target: { value: string } }) => setFlt({ ...flt, [k]: e.target.value });

  async function create(e: FormEvent) {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
    const m = await act.run(() => api('/manifests', { body }));
    if (m) router.push(`/manifests/${m.id}`);
  }

  const hubOpts = hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>);
  const vendorOpts = vendors.data?.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>);

  return (
    <Shell title="Manifests">
      <h1>Manifests</h1>
      {can('manifest:create') && (
        <form className="panel" onSubmit={create}>
          <h2>New manifest</h2>
          <div className="grid6">
            <label>Hub<select value={f.hubId} onChange={set('hubId')} required><option value="">Select…</option>{hubOpts}</select></label>
            <label>Vendor<select value={f.vendorId} onChange={set('vendorId')} required><option value="">Select…</option>{vendorOpts}</select></label>
            <label>Mode<select value={f.mode} onChange={set('mode')}><option>AIR</option><option>SURFACE</option><option>OCEAN</option></select></label>
            <label>Flight<input list="flight-master" value={f.flightNo} onChange={(e) => setF({ ...f, flightNo: e.target.value.toUpperCase() })} /><datalist id="flight-master">{(flights.data?.items ?? []).filter((x: any) => x.active).map((x: any) => <option key={x.id} value={x.data?.number}>{x.name}</option>)}</datalist></label>
            <label>Airline<input value={f.airline} onChange={set('airline')} /></label>
            <label>MAWB / master no.<input value={f.mawbNo} onChange={set('mawbNo')} /></label>
            <label>Run no.<input value={f.runNo} onChange={set('runNo')} /></label>
            <label>Vehicle no.<input value={f.vehicleNo} onChange={(e) => setF({ ...f, vehicleNo: e.target.value.toUpperCase() })} /></label>
            <label>Line haul vendor<select value={f.lineHaulVendorId} onChange={set('lineHaulVendorId')}><option value="">–</option>{vendorOpts}</select></label>
            <label>Destination hub<select value={f.destHubId} onChange={set('destHubId')}><option value="">–</option>{hubOpts}</select></label>
            <label>Vendor CD no.<input value={f.cdNo} onChange={set('cdNo')} /></label>
            <label className="btn-cell"><button className="primary" disabled={act.busy}>Create manifest</button></label>
          </div>
        </form>
      )}
      <ErrorBox error={act.error || list.error} />
      <div className="panel">
        <form className="row" style={{ marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); setApplied(flt); }}>
          <label>Search<input placeholder="Manifest / MAWB / run / vehicle / CD" value={flt.q} onChange={fs('q')} /></label>
          <label>AWB / parcel<input value={flt.awbNo} onChange={fs('awbNo')} style={{ width: 120 }} /></label>
          <label>Hub<select value={flt.hubId} onChange={fs('hubId')}><option value="">All</option>{hubOpts}</select></label>
          <label>Vendor<select value={flt.vendorId} onChange={fs('vendorId')}><option value="">All</option>{vendorOpts}</select></label>
          <label>Line haul<select value={flt.lineHaulVendorId} onChange={fs('lineHaulVendorId')}><option value="">All</option>{vendorOpts}</select></label>
          <label>Status<select value={flt.status} onChange={fs('status')}>{['', 'OPEN', 'CLOSED', 'DISPATCHED'].map((s) => <option key={s} value={s}>{s || 'All'}</option>)}</select></label>
          <label>From<input type="date" value={flt.from} onChange={fs('from')} /></label>
          <label>To<input type="date" value={flt.to} onChange={fs('to')} /></label>
          <button className="primary">Filter</button>
          <button type="button" onClick={() => { setFlt(noFilter); setApplied(noFilter); }}>Reset</button>
          <div className="spacer" />
          {can('manifest:export') && <button type="button" disabled={act.busy} onClick={() => act.run(() => openFile(`/manifests/billing.csv?${qs}`, 'manifest-billing.csv'))}>Export billing</button>}
        </form>
        <div style={{ overflowX: 'auto' }}>
        <table className="dense">
          <thead><tr><th>Manifest</th><th>Date</th><th>Hub</th><th>Dest. hub</th><th>Vendor</th><th>Line haul</th><th>MAWB</th><th>Run</th><th>Flight</th><th>Vehicle</th><th className="r">Bags</th><th className="r">AWBs</th><th className="r">Pcs</th><th className="r">Actual</th><th className="r">Chg wt</th><th className="r">Vendor wt</th><th className="r">Charges</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.map((m) => (
              <tr key={m.id}>
                <td><Link href={`/manifests/${m.id}`}>{m.manifestNo}</Link></td><td>{fmt.date(m.manifestDate ?? m.createdAt)}</td><td>{m.hub.code}</td><td>{m.destHubCode ?? ''}</td>
                <td>{m.vendor.code}</td><td>{m.lineHaulVendorCode ?? ''}</td><td>{m.mawbNo}</td><td>{m.runNo}</td><td>{m.flightNo}</td><td>{m.vehicleNo}</td>
                <td className="r">{m.bagCount}</td><td className="r">{m.awbCount}</td><td className="r">{m.pieces}</td><td className="r">{m.actualWeight}</td><td className="r">{m.chargeableWeight}</td>
                <td className="r">{m.vendorWeight != null ? Number(m.vendorWeight) : ''}</td><td className="r">{m.chargeTotal ? fmt.money(m.chargeTotal) : ''}</td><td><Badge value={m.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </Shell>
  );
}
