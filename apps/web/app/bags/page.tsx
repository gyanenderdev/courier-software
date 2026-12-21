'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function Bags() {
  const router = useRouter();
  const bags = useApi<any[]>('/bags');
  const hubs = useApi<any[]>('/hubs');
  const [hubId, setHubId] = useState('');
  const [destination, setDestination] = useState('');
  const [sortingCode, setSortingCode] = useState('');
  const act = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const b = await act.run(() => api('/bags', { body: { hubId, destination: destination || undefined, sortingCode: sortingCode || undefined } }));
    if (b) router.push(`/bags/${b.id}`);
  }

  return (
    <Shell title="Bagging">
      <h1>Bagging</h1>
      {can('manifest:create') && (
        <form className="panel row" onSubmit={create}>
          <label>Hub<select value={hubId} onChange={(e) => setHubId(e.target.value)} required><option value="">Select…</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code} · {h.name}</option>)}</select></label>
          <label>Destination<input value={destination} onChange={(e) => setDestination(e.target.value.toUpperCase())} placeholder="SYD" /></label>
          <label>Sorting code<input value={sortingCode} onChange={(e) => setSortingCode(e.target.value.toUpperCase())} placeholder="AU-1" /></label>
          <button className="primary" disabled={act.busy}>New bag</button>
        </form>
      )}
      <ErrorBox error={act.error || bags.error} />
      <div className="panel">
        <table>
          <thead><tr><th>Bag</th><th>Hub</th><th>Destination</th><th className="r">AWBs</th><th className="r">Weight</th><th>Created</th><th>Status</th></tr></thead>
          <tbody>
            {bags.data?.map((b) => (
              <tr key={b.id}>
                <td><Link href={`/bags/${b.id}`}>{b.bagNo}</Link></td><td>{b.hub.code}</td><td>{b.destination}{b.sortingCode ? <span className="muted"> · {b.sortingCode}</span> : null}</td>
                <td className="r">{b._count.shipments}</td><td className="r">{b.weight ? Number(b.weight) : ''}</td><td>{fmt.dateTime(b.createdAt)}</td><td><Badge value={b.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
