'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useRef, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile, upload } from '@/lib/api';

export default function DrsPage() {
  const { id } = useParams<{ id: string }>();
  const { data: d, error, setData } = useApi<any>(`/drs/${id}`);
  const [awbNo, setAwbNo] = useState('');
  const act = useAction();
  const ref = useRef<HTMLInputElement>(null);
  if (!d) return <Shell><ErrorBox error={error} /></Shell>;

  const manager = can('drs:create');
  const scan = async (e: FormEvent) => {
    e.preventDefault();
    const r = await act.run(() => api(`/drs/${d.id}/scan`, { body: { awbNo: awbNo.trim() } }));
    if (r) setData(r);
    setAwbNo('');
    ref.current?.focus();
  };
  const call = (path: string, body: unknown = {}) => act.run(async () => setData(await api(`/drs/${d.id}${path}`, { body })));
  const delivered = (it: any) => {
    const receiverName = window.prompt(`Received by (name) for ${it.shipment.awbNo}?`);
    if (!receiverName) return;
    const otp = it.otpRequired ? window.prompt(`Delivery OTP the receiver got for ${it.shipment.awbNo}?`) : undefined;
    if (it.otpRequired && !otp) return;
    if (it.codDue && !window.confirm(`COD of ₹ ${Number(it.codDue).toFixed(2)} received for ${it.shipment.awbNo}?`)) return;
    void call(`/items/${it.id}/result`, { result: 'DELIVERED', receiverName, ...(otp ? { otp: otp.trim() } : {}), ...(it.codDue ? { codCollected: true } : {}) });
  };
  const undelivered = (it: any) => {
    const reason = window.prompt(`Why was ${it.shipment.awbNo} not delivered?`);
    if (reason) void call(`/items/${it.id}/result`, { result: 'UNDELIVERED', reason });
  };
  const pod = (it: any, file?: File) => file && act.run(async () => setData(await upload(`/drs/${d.id}/items/${it.id}/pod`, file)));
  const done = d.items.filter((i: any) => i.result !== 'PENDING').length;

  return (
    <Shell title={d.drsNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>DRS {d.drsNo}</h1>
        <Badge value={d.status} />
        <span className="muted">{fmt.date(d.date)} · {d.hub.name} · {d.deliveryBoy.name} {d.vehicleNo ?? ''}</span>
        <div className="spacer" />
        <button onClick={() => window.print()}>Print</button>
        {d.status === 'OPEN' && manager && <button className="primary" disabled={act.busy || !d.items.length} onClick={() => call('/dispatch')}>Hand over (out for delivery)</button>}
        {d.status === 'OUT' && can('drs:update') && <button className="primary" disabled={act.busy} onClick={() => call('/close')}>Close DRS</button>}
      </div>
      <ErrorBox error={act.error} />
      {d.status === 'OPEN' && manager && (
        <form className="panel row scan" onSubmit={scan}>
          <label>Scan AWB<input ref={ref} autoFocus value={awbNo} onChange={(e) => setAwbNo(e.target.value.toUpperCase())} required /></label>
          <button className="primary" disabled={act.busy}>Add</button>
        </form>
      )}
      <div className="panel">
        <h2>{d.items.length} AWBs · {done} done</h2>
        <table>
          <thead><tr><th>AWB</th><th>Consignee</th><th>Address</th><th className="r">Pcs</th><th>Payment</th><th>Result</th><th></th></tr></thead>
          <tbody>
            {d.items.map((it: any) => {
              const c = it.shipment.consignee;
              return (
                <tr key={it.id}>
                  <td><Link href={`/shipments/${it.shipment.awbNo}`}>{it.shipment.awbNo}</Link></td>
                  <td>{c.name}<br /><a href={`tel:${c.phone}`}>{c.phone}</a></td>
                  <td>{c.line1}, {c.city} {c.pincode ?? ''}</td>
                  <td className="r">{it.shipment.pieces}</td>
                  <td>{it.shipment.paymentMode}{it.shipment.paymentMode !== 'CREDIT' && <> · ₹ {fmt.money(it.shipment.taxableAmount)}</>}</td>
                  <td>
                    <Badge value={it.result} />
                    {it.receiverName && <div className="muted">{it.receiverName}{it.relation ? ` (${it.relation})` : ''}</div>}
                    {it.reason && <div className="muted">{it.reason}</div>}
                  </td>
                  <td>
                    {d.status === 'OPEN' && manager && <button className="link" onClick={() => call('/remove', { awbNo: it.shipment.awbNo })}>Remove</button>}
                    {d.status === 'OUT' && it.result === 'PENDING' && can('drs:update') && (
                      <div className="row" style={{ gap: 6 }}>
                        <button className="primary" disabled={act.busy} onClick={() => delivered(it)}>Delivered</button>
                        <button className="danger" disabled={act.busy} onClick={() => undelivered(it)}>Not delivered</button>
                      </div>
                    )}
                    {it.result === 'DELIVERED' && (it.podPath
                      ? <button className="link" onClick={() => act.run(() => openFile(`/shipments/${it.shipment.id}/pod`))}>View POD</button>
                      : can('drs:pod_upload') && <label className="link" style={{ cursor: 'pointer', color: 'var(--brand)' }}>Upload POD<input type="file" accept="image/jpeg,image/png,application/pdf" capture="environment" hidden onChange={(e) => pod(it, e.target.files?.[0])} /></label>)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
