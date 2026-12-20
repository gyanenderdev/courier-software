'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function DrsList() {
  const router = useRouter();
  const list = useApi<any[]>('/drs');
  const manager = can('drs:create');
  const hubs = useApi<any[]>(manager ? '/hubs' : null);
  const staff = useApi<any[]>(manager ? '/staff' : null);
  const [f, setF] = useState({ hubId: '', deliveryBoyId: '', date: new Date().toISOString().slice(0, 10), vehicleNo: '' });
  const act = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api('/drs', { body: { ...f, vehicleNo: f.vehicleNo || undefined } }));
    if (r) router.push(`/drs/${r.id}`);
  }

  return (
    <Shell title="Delivery run sheets">
      <h1>Delivery run sheets (DRS)</h1>
      <ErrorBox error={act.error || list.error} />
      {manager && (
        <form className="panel row" onSubmit={create}>
          <label>Hub<select value={f.hubId} onChange={(e) => setF({ ...f, hubId: e.target.value })} required><option value="">Select…</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
          <label>Delivery person<select value={f.deliveryBoyId} onChange={(e) => setF({ ...f, deliveryBoyId: e.target.value })} required><option value="">Select…</option>{staff.data?.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role.name})</option>)}</select></label>
          <label>Date<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></label>
          <label>Vehicle<input value={f.vehicleNo} onChange={(e) => setF({ ...f, vehicleNo: e.target.value.toUpperCase() })} style={{ width: 130 }} /></label>
          <button className="primary" disabled={act.busy}>New DRS</button>
        </form>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>DRS</th><th>Date</th><th>Hub</th><th>Delivery person</th><th className="r">AWBs</th><th>Status</th></tr></thead>
          <tbody>{list.data?.map((d) => <tr key={d.id}><td><Link href={`/drs/${d.id}`}>{d.drsNo}</Link></td><td>{fmt.date(d.date)}</td><td>{d.hub.code}</td><td>{d.deliveryBoy.name}</td><td className="r">{d._count.items}</td><td><Badge value={d.status} /></td></tr>)}</tbody>
        </table>
      </div>
    </Shell>
  );
}
