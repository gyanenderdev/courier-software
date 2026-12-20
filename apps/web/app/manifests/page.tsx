'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function Manifests() {
  const router = useRouter();
  const list = useApi<any[]>('/manifests');
  const hubs = useApi<any[]>('/hubs');
  const vendors = useApi<any[]>('/vendors');
  const flights = useApi<{ items: any[] }>('/masters/flight?pageSize=200');
  const [f, setF] = useState({ hubId: '', vendorId: '', mode: 'AIR', flightNo: '', mawbNo: '', runNo: '' });
  const act = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
    const m = await act.run(() => api('/manifests', { body }));
    if (m) router.push(`/manifests/${m.id}`);
  }

  return (
    <Shell title="Manifests">
      <h1>Manifests</h1>
      {can('manifest:create') && (
        <form className="panel row" onSubmit={create}>
          <label>Hub<select value={f.hubId} onChange={(e) => setF({ ...f, hubId: e.target.value })} required><option value="">Select…</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
          <label>Vendor<select value={f.vendorId} onChange={(e) => setF({ ...f, vendorId: e.target.value })} required><option value="">Select…</option>{vendors.data?.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}</select></label>
          <label>Mode<select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option>AIR</option><option>SURFACE</option><option>OCEAN</option></select></label>
          <label>Flight<input list="flight-master" value={f.flightNo} onChange={(e) => setF({ ...f, flightNo: e.target.value.toUpperCase() })} style={{ width: 100 }} /><datalist id="flight-master">{(flights.data?.items ?? []).filter((x: any) => x.active).map((x: any) => <option key={x.id} value={x.data?.number}>{x.name}</option>)}</datalist></label>
          <label>MAWB<input value={f.mawbNo} onChange={(e) => setF({ ...f, mawbNo: e.target.value })} style={{ width: 140 }} /></label>
          <label>Run no.<input value={f.runNo} onChange={(e) => setF({ ...f, runNo: e.target.value })} style={{ width: 100 }} /></label>
          <button className="primary" disabled={act.busy}>New manifest</button>
        </form>
      )}
      <ErrorBox error={act.error || list.error} />
      <div className="panel">
        <table>
          <thead><tr><th>Manifest</th><th>Hub</th><th>Vendor</th><th>Flight</th><th>MAWB</th><th className="r">Bags</th><th>Created</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.map((m) => (
              <tr key={m.id}>
                <td><Link href={`/manifests/${m.id}`}>{m.manifestNo}</Link></td><td>{m.hub.code}</td><td>{m.vendor.name}</td><td>{m.flightNo}</td><td>{m.mawbNo}</td>
                <td className="r">{m._count.bags}</td><td>{fmt.dateTime(m.createdAt)}</td><td><Badge value={m.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
