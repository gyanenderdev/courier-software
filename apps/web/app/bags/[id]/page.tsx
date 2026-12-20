'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useRef, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

export default function BagPage() {
  const { id } = useParams<{ id: string }>();
  const { data: bag, error, setData } = useApi<any>(`/bags/${id}`);
  const [awbNo, setAwbNo] = useState('');
  const act = useAction();
  const ref = useRef<HTMLInputElement>(null);

  if (!bag) return <Shell><ErrorBox error={error} /></Shell>;
  const editable = bag.status === 'OPEN' && can('manifest:update');

  async function scan(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api(`/bags/${bag.id}/scan`, { body: { awbNo: awbNo.trim() } }));
    if (r) setData(r);
    setAwbNo('');
    ref.current?.focus();
  }

  return (
    <Shell title={bag.bagNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Bag {bag.bagNo}</h1>
        <Badge value={bag.status} />
        <span className="muted">{bag.hub.name} → {bag.destination ?? '–'}</span>
        {bag.manifest && <Link href={`/manifests/${bag.manifest.id}`}>{bag.manifest.manifestNo}</Link>}
        <div className="spacer" />
        {editable && <button className="primary" disabled={act.busy || (!bag.shipments.length && !bag.parts?.length)} onClick={() => act.run(async () => setData(await api(`/bags/${bag.id}/close`, { body: {} })))}>Close bag</button>}
      </div>
      <ErrorBox error={act.error} />
      {editable && (
        <form className="panel row scan" onSubmit={scan}>
          <label>Scan AWB / split part no. into bag<input ref={ref} autoFocus value={awbNo} onChange={(e) => setAwbNo(e.target.value.toUpperCase())} required /></label>
          <button className="primary" disabled={act.busy}>Add</button>
        </form>
      )}
      <div className="panel">
        <h2>{bag.shipments.length} AWBs{bag.parts?.length ? ` + ${bag.parts.length} split parts` : ''} {bag.weight ? `· ${Number(bag.weight)} kg` : ''}</h2>
        <table>
          <thead><tr><th>AWB</th><th>Dest.</th><th className="r">Pcs</th><th className="r">Actual</th><th className="r">Chg</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {bag.shipments.map((s: any) => (
              <tr key={s.id}>
                <td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td><td>{s.destCountry}</td><td className="r">{s.pieces}</td>
                <td className="r">{Number(s.actualWeight)}</td><td className="r">{Number(s.chargeableWeight)}</td><td><Badge value={s.status} /></td>
                <td>{editable && <button className="link" onClick={() => act.run(async () => setData(await api(`/bags/${bag.id}/remove`, { body: { awbNo: s.awbNo } })))}>Remove</button>}</td>
              </tr>
            ))}
            {bag.parts?.map((p: any) => (
              <tr key={p.id}>
                <td><Link href={`/shipments/${p.shipment.awbNo}`}>{p.pcNo}</Link> <span className="badge">Split</span></td><td>{p.shipment.destCountry}</td><td className="r">{p.pieces}</td>
                <td className="r">{Number(p.weight)}</td><td className="r">{Number(p.weight)}</td><td><Badge value={p.shipment.status} /></td>
                <td>{editable && <button className="link" onClick={() => act.run(async () => setData(await api(`/bags/${bag.id}/remove`, { body: { awbNo: p.pcNo } })))}>Remove</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
