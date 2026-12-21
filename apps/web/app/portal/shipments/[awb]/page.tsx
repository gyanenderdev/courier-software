'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import PortalShell from '@/components/PortalShell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, fmt, openFile } from '@/lib/api';

/** Documents our team shared and the notes on this AWB; the customer can reply. */
function Notes({ awb }: { awb: string }) {
  const docs = useApi<{ rows: any[] }>(`/portal/shipments/${awb}/attachments`);
  const notes = useApi<{ rows: any[] }>(`/portal/shipments/${awb}/comments`);
  const act = useAction();
  const [text, setText] = useState('');
  async function add(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api(`/portal/shipments/${awb}/comments`, { body: { text } }));
    if (r) { notes.setData(r as any); setText(''); }
  }
  return (
    <div className="grid2">
      <div className="panel">
        <h2>Documents</h2>
        {docs.data?.rows.length ? (
          <ul>{docs.data.rows.map((d) => <li key={d.id}><a href="#" onClick={(e) => { e.preventDefault(); void act.run(() => openFile(`/portal/shipments/${awb}/attachments/${d.id}`)); }}>{d.name}</a> <span className="muted">{fmt.date(d.createdAt)}</span></li>)}</ul>
        ) : <p className="muted">No documents shared yet.</p>}
      </div>
      <div className="panel">
        <h2>Notes</h2>
        <ErrorBox error={act.error} />
        <form className="row" onSubmit={add} style={{ marginBottom: 10 }}>
          <input style={{ flex: 1 }} value={text} onChange={(e) => setText(e.target.value)} required minLength={2} maxLength={1000} placeholder="Write a note to our team" />
          <button disabled={act.busy}>Send</button>
        </form>
        <ul className="comments">{notes.data?.rows.map((c) => <li key={c.id} className="shared"><div>{c.text}</div><span className="muted">{c.by ?? 'You'} · {fmt.dateTime(c.createdAt)}</span></li>)}</ul>
      </div>
    </div>
  );
}

const addr = (a: any) => [a?.company, a?.line1, a?.line2, [a?.city, a?.state, a?.pincode].filter(Boolean).join(' '), a?.country].filter(Boolean).join(', ');

function Detail() {
  const { awb } = useParams<{ awb: string }>();
  const sp = useSearchParams();
  const { data: s, error, setData } = useApi<any>(`/portal/shipments/${awb}`);
  const act = useAction();
  if (!s) return <ErrorBox error={error} />;

  async function cancel() {
    if (!window.confirm(`Cancel AWB ${s.awbNo}? This cannot be undone.`)) return;
    const r = await act.run(() => api(`/portal/shipments/${s.awbNo}/cancel`, { method: 'POST' }));
    if (r) setData(r);
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>AWB {s.awbNo}</h1>
        <Badge value={s.status} />
        <div className="spacer" />
        {s.status !== 'CANCELLED' && s.labelAllowed !== false && <button onClick={() => act.run(() => openFile(`/portal/shipments/${s.awbNo}/label`))}>Print label</button>}
        <Link href={`/portal/complaints?awb=${s.awbNo}`} className="btn">Raise complaint</Link>
        {s.status === 'BOOKED' && <button className="danger" disabled={act.busy} onClick={cancel}>Cancel booking</button>}
      </div>
      {sp.get('booked') && <div className="panel" style={{ background: '#e3f4ea', borderColor: '#b7e1c6' }}>Booked. Print the label and stick it on the parcel. Our team will pick it up or you can drop it at our office.</div>}
      <ErrorBox error={act.error} />
      <div className="grid2">
        <div className="panel kv">
          <div>Booked on</div><div>{fmt.date(s.bookingDate)}</div>
          <div>Service</div><div>{s.service?.name}</div>
          {s.forwardingNo && <><div>Carrier tracking no.</div><div>{s.forwardingNo}</div></>}
          <div>Reference</div><div>{s.referenceNo || '–'}</div>
          <div>From</div><div><b>{s.shipper?.name}</b><br />{addr(s.shipper)}</div>
          <div>To</div><div><b>{s.consignee?.name}</b><br />{addr(s.consignee)}<br />{s.consignee?.phone}</div>
          <div>Pieces / weight</div><div>{s.pieces} pcs · actual {Number(s.actualWeight)} kg · chargeable {Number(s.chargeableWeight)} kg</div>
          <div>Contents</div><div>{s.contents || '–'} {Number(s.declaredValue) ? `· value ${s.currency} ${fmt.money(s.declaredValue)}` : ''}</div>
          {s.taxableAmount != null && <><div>Charges</div><div>Freight {fmt.money(s.freight)} + fuel {fmt.money(s.fuelSurcharge)} + other {fmt.money(s.otherCharges)} = <b>₹ {fmt.money(s.taxableAmount)}</b> <span className="muted">(excl. GST)</span></div></>}
          <div>Invoice</div><div>{s.invoice ? s.invoice.invoiceNo : 'Not billed yet'}</div>
          {s.deliveredAt && <><div>Delivered</div><div>{fmt.dateTime(s.deliveredAt)}{s.receiverName ? ` · received by ${s.receiverName}` : ''}</div></>}
        </div>
        <div className="panel">
          <h2>Tracking</h2>
          {s.events.length ? (
            <ul className="track">
              {s.events.map((e: any, i: number) => (
                <li key={i}><b>{e.description}</b>{e.location ? ` · ${e.location}` : ''}<div className="when">{fmt.dateTime(e.eventAt)}</div></li>
              ))}
            </ul>
          ) : <p className="muted">No updates yet.</p>}
        </div>
      </div>
      <Notes awb={s.awbNo} />
    </>
  );
}

export default function PortalShipment() {
  return <PortalShell title="Shipment"><Suspense><Detail /></Suspense></PortalShell>;
}
