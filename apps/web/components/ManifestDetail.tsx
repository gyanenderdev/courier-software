'use client';

import { FormEvent, useRef, useState } from 'react';
import { Badge, ErrorBox, useAction } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

/** One customer handover manifest: its AWBs, and (for staff at the hub) the receive-by-scan box. */
export default function ManifestDetail({ m, staff, onChange, onClose }: { m: any; staff: boolean; onChange: (m: any) => void; onClose: () => void }) {
  const [awb, setAwb] = useState('');
  const [weight, setWeight] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const act = useAction();
  const base = staff ? '/customer-manifests' : '/portal/manifests';
  const got = m.items.filter((i: any) => i.receivedAt).length;
  const live = m.status !== 'CANCELLED' && m.status !== 'RECEIVED';

  async function scan(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api(`/customer-manifests/${m.id}/receive`, { body: { awbNo: awb, weight: weight ? Number(weight) : undefined } }));
    if (r) { onChange(r); setAwb(''); setWeight(''); }
    box.current?.focus();
  }
  const run = (path: string) => async () => { const r = await act.run(() => api(path, { body: {} })); if (r) onChange(r); };

  return (
    <div className="panel compact">
      <div className="row" style={{ marginBottom: 6 }}>
        <h2 style={{ margin: 0 }}>{m.manifestNo}</h2>
        <Badge value={m.status} />
        <span className="muted">{staff && `${m.customer.code} · ${m.customer.name} · `}{fmt.date(m.manifestDate)} · hub {m.hub?.code ?? '–'} · {m.bags} bags · {got}/{m.items.length} received</span>
        <div className="spacer" />
        {live && got === 0 && (staff ? can('transfer:update') : true) && <button type="button" onClick={run(`${base}/${m.id}/cancel`)} disabled={act.busy}>Cancel manifest</button>}
        <button type="button" onClick={onClose}>Close</button>
      </div>
      {staff && live && can('awb:inscan') && (
        <form className="row" onSubmit={scan} style={{ marginBottom: 8 }}>
          <label>Scan AWB<input ref={box} autoFocus value={awb} onChange={(e) => setAwb(e.target.value.toUpperCase())} required /></label>
          <label>Weight (kg, optional)<input type="number" step="0.001" min="0" value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
          <button className="primary" disabled={act.busy}>Receive</button>
          <div className="spacer" />
          <button type="button" onClick={run(`/customer-manifests/${m.id}/receive-all`)} disabled={act.busy}>Receive all remaining</button>
        </form>
      )}
      <ErrorBox error={act.error} />
      <table className="dense">
        <thead><tr><th>AWB</th><th>Booked</th><th>Consignee</th><th>Destination</th><th>Service</th><th className="r">PCS</th><th className="r">Weight</th><th className="r">In-scan wt</th><th>Status</th><th>Received</th></tr></thead>
        <tbody>
          {m.items.map((i: any) => (
            <tr key={i.id} className={i.receivedAt ? 'ok' : ''}>
              <td>{i.shipment.awbNo}</td><td>{fmt.date(i.shipment.bookingDate)}</td><td>{i.shipment.consignee?.name}</td><td>{i.shipment.destCity} {i.shipment.destCountry}</td><td>{i.shipment.service?.code}</td>
              <td className="r">{i.shipment.pieces}</td><td className="r">{Number(i.shipment.actualWeight)}</td><td className="r">{i.shipment.inScanWeight ? Number(i.shipment.inScanWeight) : ''}</td>
              <td><Badge value={i.shipment.status} /></td><td>{i.receivedAt ? fmt.dateTime(i.receivedAt) : <span className="muted">pending</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
