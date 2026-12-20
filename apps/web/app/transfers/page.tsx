'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function Transfers() {
  const router = useRouter();
  const list = useApi<any[]>('/transfers');
  const incoming = useApi<any[]>('/transfers?incoming=true');
  const hubs = useApi<any[]>('/hubs');
  const [f, setF] = useState({ fromHubId: '', toHubId: '', vehicleNo: '', driverName: '' });
  const act = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
    const r = await act.run(() => api('/transfers', { body }));
    if (r) router.push(`/transfers/${r.id}`);
  }

  const Table = ({ rows }: { rows: any[] | null }) => (
    <table>
      <thead><tr><th>Transfer</th><th>From</th><th>To</th><th>Vehicle</th><th className="r">AWBs</th><th>Dispatched</th><th>Received</th><th>Status</th></tr></thead>
      <tbody>{rows?.map((t) => <tr key={t.id}><td><Link href={`/transfers/${t.id}`}>{t.transferNo}</Link></td><td>{t.fromHub.code}</td><td>{t.toHub.code}</td><td>{t.vehicleNo}</td><td className="r">{t._count.items}</td><td>{fmt.dateTime(t.dispatchedAt)}</td><td>{fmt.dateTime(t.receivedAt)}</td><td><Badge value={t.status} /></td></tr>)}</tbody>
    </table>
  );

  return (
    <Shell title="Hub transfers">
      <h1>Hub-to-hub transfers</h1>
      <ErrorBox error={act.error || list.error} />
      {can('transfer:create') && (
        <form className="panel row" onSubmit={create}>
          <label>From hub<select value={f.fromHubId} onChange={(e) => setF({ ...f, fromHubId: e.target.value })} required><option value="">Select…</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
          <label>To hub<select value={f.toHubId} onChange={(e) => setF({ ...f, toHubId: e.target.value })} required><option value="">Select…</option>{hubs.data?.filter((h) => h.id !== f.fromHubId).map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
          <label>Vehicle<input value={f.vehicleNo} onChange={(e) => setF({ ...f, vehicleNo: e.target.value.toUpperCase() })} style={{ width: 130 }} /></label>
          <label>Driver<input value={f.driverName} onChange={(e) => setF({ ...f, driverName: e.target.value })} /></label>
          <button className="primary" disabled={act.busy}>New transfer</button>
        </form>
      )}
      {!!incoming.data?.length && (
        <div className="panel">
          <h2>Incoming to my hub ({incoming.data.length})</h2>
          <Table rows={incoming.data} />
        </div>
      )}
      <div className="panel"><h2>All transfers</h2><Table rows={list.data} /></div>
    </Shell>
  );
}
