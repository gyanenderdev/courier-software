'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function CustomsBatches() {
  const router = useRouter();
  const list = useApi<any[]>('/customs/batches');
  const manifests = useApi<any[]>(can('manifest:view') && can('customs:create') ? '/manifests' : null);
  const [f, setF] = useState({ manifestId: '', direction: 'EXPORT', port: '' });
  const act = useAction();

  async function fromManifest(e: FormEvent) {
    e.preventDefault();
    const b = await act.run(() => api('/customs/batches', { body: { manifestId: f.manifestId, direction: f.direction, port: f.port || undefined } }));
    if (b) router.push(`/customs/batches/${(b as any).id}`);
  }

  return (
    <Shell title="Customs batches">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Customs filing batches</h1>
        <div className="spacer" />
        <Link href="/customs" className="button">CSB / CBE worklist</Link>
      </div>
      <ErrorBox error={act.error || list.error} />
      {manifests.data && (
        <form className="panel" onSubmit={fromManifest}>
          <h3 className="sec-title">New batch from a manifest</h3>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label>Manifest<select required value={f.manifestId} onChange={(e) => setF({ ...f, manifestId: e.target.value })} style={{ minWidth: 280 }}>
              <option value="">Pick a manifest</option>
              {manifests.data.map((m) => <option key={m.id} value={m.id}>{m.manifestNo} · {m.vendor?.code} · {m.mawbNo || 'no MAWB'} · {fmt.date(m.departureAt || m.createdAt)}</option>)}
            </select></label>
            <label>Direction<select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="EXPORT">Export (CSB)</option><option value="IMPORT">Import (CBE)</option></select></label>
            <label>Port code<input value={f.port} placeholder="from settings" onChange={(e) => setF({ ...f, port: e.target.value })} style={{ width: 120 }} /></label>
            <button className="primary" disabled={act.busy}>Create batch</button>
          </div>
          <p className="muted" style={{ margin: '8px 0 0' }}>Every AWB in the manifest must be “Ready to file”. MAWB, flight and date come from the manifest. You can also pick AWBs on the worklist.</p>
        </form>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>Batch</th><th>Created</th><th>Type</th><th>Port</th><th>MAWB</th><th>Flight</th><th className="r">AWBs</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.map((b) => (
              <tr key={b.id}>
                <td><Link href={`/customs/batches/${b.id}`}>{b.batchNo}</Link></td>
                <td>{fmt.dateTime(b.createdAt)}</td>
                <td>{b.direction === 'EXPORT' ? 'Export · CSB' : 'Import · CBE'}</td>
                <td>{b.port}</td>
                <td>{b.mawbNo}</td>
                <td>{[b.flightNo, fmt.date(b.flightDate)].filter(Boolean).join(' · ')}</td>
                <td className="r">{b._count.entries}</td>
                <td><Badge value={b.status} /></td>
              </tr>
            ))}
            {list.data && !list.data.length && <tr><td colSpan={8} className="muted">No batches yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
