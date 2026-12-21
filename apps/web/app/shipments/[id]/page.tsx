'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { ChangeList } from '@/components/History';
import Shell from '@/components/Shell';
import { ExtrasView } from '@/components/BookingExtras';
import PurchaseBilling from '@/components/PurchaseBilling';
import SalesBilling from '@/components/SalesBilling';
import ShipmentAlerts from '@/components/ShipmentAlerts';
import WeightPanel from '@/components/WeightPanel';
import SplitAwb from '@/components/SplitAwb';
import AwbTabs from '@/components/AwbTabs';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';

const EVENT_CODES = ['PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'ARRIVED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'ON_HOLD', 'RTO', 'OTHER'];

function Addr({ a }: { a: any }) {
  return (
    <div>
      <b>{a.name}</b>{a.company ? `, ${a.company}` : ''}
      <br />{a.line1}{a.line2 ? `, ${a.line2}` : ''}
      <br />{a.city} {a.state} {a.pincode} {a.country}
      <br /><span className="muted">{a.phone} {a.email}</span>
      {a.taxId && <><br /><span className="muted">Tax/KYC: {a.taxId}</span></>}
    </div>
  );
}

const ACTION_LABEL: Record<string, string> = {
  create: 'Booked', update: 'Edited', cancel: 'Cancelled', hold: 'Put on hold', unhold: 'Hold released', inscan: 'In-scanned',
  forwarding_no: 'Forwarding no. set', carrier_book: 'Booked with carrier',
  clone: 'Cloned to new AWB', cloned_from: 'Cloned', attachment_add: 'Document added', attachment_remove: 'Document removed', pod_upload: 'POD uploaded',
  sales_billing: 'Sales billing changed',
};

function History({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const { data } = useApi<{ rows: any[] }>(open ? `/shipments/${id}/history` : null);
  return (
    <div className="panel">
      <div className="row">
        <h2 style={{ margin: 0 }}>History</h2>
        <span className="muted">every edit, hold and status change with who did it</span>
        <div className="spacer" />
        <button onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show history'}</button>
      </div>
      {open && data && (
        <table style={{ marginTop: 10 }}>
          <thead><tr><th>When</th><th>What</th><th>Details</th><th>By</th></tr></thead>
          <tbody>
            {data.rows.map((r, i) => (
              <tr key={i}>
                <td>{fmt.dateTime(r.at)}</td>
                <td>{r.kind === 'change' ? <b>{ACTION_LABEL[r.action] ?? r.action.replace(/_/g, ' ')}</b> : <Badge value={r.action} />}</td>
                <td className="muted">{r.kind === 'tracking' ? `${r.detail?.description ?? ''}${r.detail?.location ? ` · ${r.detail.location}` : ''}` : r.detail?.changes ? <ChangeList r={{ changes: Object.entries(r.detail.changes).map(([field, c]: [string, any]) => ({ field, from: c.from, to: c.to })), created: null, deleted: null, details: null }} /> : summary(r.detail)}</td>
                <td>{r.by || '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** ITD-style Sales Billing / Purchase Billing tabs. */
function BillingTabs({ s, setData, reload }: { s: any; setData: (v: any) => void; reload: () => Promise<void> }) {
  const [tab, setTab] = useState<'sales' | 'purchase'>('sales');
  const showPurchase = s.purchaseAmount !== undefined;
  return (
    <div className="panel">
      <div className="tabs-inline">
        <button type="button" className={tab === 'sales' ? 'on' : ''} onClick={() => setTab('sales')}>Sales billing</button>
        {showPurchase && <button type="button" className={tab === 'purchase' ? 'on' : ''} onClick={() => setTab('purchase')}>Purchase billing</button>}
      </div>
      {tab === 'sales' || !showPurchase ? <SalesBilling s={s} onSaved={(x) => setData(x)} /> : <PurchaseBilling s={s} onSaved={() => void reload()} />}
    </div>
  );
}

function summary(d: any): string {
  if (!d || typeof d !== 'object') return '';
  if (d.reason) return `Reason: ${d.reason}`;
  return Object.entries(d)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .slice(0, 6)
    .map(([k, v]) => `${k}: ${v}`)
    .join(' · ');
}

function Detail() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const { data: s, error, reload, setData } = useApi<any>(`/shipments/${id}`);
  const act = useAction();
  const [ev, setEv] = useState({ code: 'IN_TRANSIT', description: '', location: '' });
  const [fwd, setFwd] = useState('');

  if (!s) return <ErrorBox error={error} />;

  async function addEvent(e: FormEvent) {
    e.preventDefault();
    const ok = await act.run(() => api(`/tracking/shipments/${s.id}/events`, { body: { ...ev, location: ev.location || undefined } }));
    if (ok !== undefined) {
      setEv({ ...ev, description: '', location: '' });
      await reload();
    }
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>AWB {s.awbNo}</h1>
        <Badge value={s.status} />
        <div className="spacer" />
        {s.forwardingNo && s.service?.vendor && <span className="muted">{s.service.vendor.name}: <b>{s.forwardingNo}</b></span>}
        {can('awb:carrier_book') && !s.forwardingNo && !s.onHold && s.status !== 'CANCELLED' && (
          <button className="primary" disabled={act.busy} onClick={() => act.run(async () => setData(await api(`/shipments/${s.id}/carrier-book`, { method: 'POST' })))}>Book with carrier</button>
        )}
        {can('crm:create') && <Link className="button" href={`/tickets?awb=${s.awbNo}`}>Raise complaint</Link>}
        {s.originCountry !== s.destCountry && <button onClick={() => act.run(() => openFile(`/shipments/${s.id}/commercial-invoice`))}>Commercial invoice</button>}
        {can('customs:view') && (s.originCountry === 'IN') !== (s.destCountry === 'IN') && <Link className="button" href={`/customs/${s.awbNo}`}>Customs</Link>}
        {s.editAwbNo && s.status !== 'CANCELLED' && <button disabled={act.busy} onClick={() => {
          const no = window.prompt('New AWB no.', s.awbNo);
          if (no && no.trim().toUpperCase() !== s.awbNo) void act.run(async () => { const r = await api(`/shipments/${s.id}`, { method: 'PATCH', body: { awbNo: no.trim().toUpperCase() } }); setData(r); });
        }}>Change AWB no.</button>}
        {!s.hideLabelPrint && <button onClick={() => act.run(() => openFile(`/shipments/${s.id}/awb-label`))}>AWB label</button>}
        {s.manualPdfEmail && s.status !== 'CANCELLED' && <button onClick={() => act.run(async () => { const r = await api(`/notifications/awb-pdf/${s.id}`, { body: { recipients: ['CUSTOMER'] } }); window.alert(`AWB PDF email queued (${r.queued})`); })}>Email AWB PDF</button>}
        {s.forwardingNo && !s.hideLabelPrint && <button onClick={() => act.run(() => openFile(`/shipments/${s.id}/label`))}>Carrier label</button>}
        {s.podPath && <button onClick={() => act.run(() => openFile(`/shipments/${s.id}/pod`))}>POD</button>}
        <Link className="button" href={`/track/${s.awbNo}`} target="_blank">Track</Link>
        {can('awb:hold') && s.status !== 'CANCELLED' && !s.onHold && !s.invoice && (
          <button disabled={act.busy} onClick={() => {
            const reason = window.prompt('Reason for putting this AWB on hold?');
            if (reason) void act.run(async () => setData(await api(`/shipments/${s.id}/hold`, { body: { reason } })));
          }}>Put on hold</button>
        )}
        {can('awb:hold') && s.onHold && (
          <button className="primary" disabled={act.busy} onClick={() => {
            const reason = window.prompt('Release note (optional)', '');
            if (reason !== null) void act.run(async () => setData(await api(`/shipments/${s.id}/unhold`, { body: { reason: reason || undefined } })));
          }}>Release hold</button>
        )}
        {can('awb:delete') && !['CANCELLED', 'DELIVERED'].includes(s.status) && !s.invoice && !s.bag && (
          <button className="danger" disabled={act.busy} onClick={() => {
            const reason = window.prompt('Reason for cancelling this AWB?');
            if (reason) void act.run(async () => setData(await api(`/shipments/${s.id}/cancel`, { body: { reason } })));
          }}>Cancel AWB</button>
        )}
      </div>
      {s.onHold && (
        <div className="hold-banner">
          <b>On hold</b> since {fmt.dateTime(s.heldAt)}: {s.holdReason}
          <span className="muted"> · not bagged, put on a DRS, sent to the carrier or invoiced until released</span>
        </div>
      )}
      {s.status === 'CANCELLED' && s.cancelReason && (
        <div className="hold-banner cancelled"><b>Cancelled</b> {s.cancelledAt ? `on ${fmt.dateTime(s.cancelledAt)}` : ''}: {s.cancelReason}</div>
      )}
      {sp.get('carrierError') && <div className="error">Booking saved, but the carrier API failed: {sp.get('carrierError')}</div>}
      <ErrorBox error={act.error} />
      <div className="grid2">
        <div className="panel">
          <h2>Shipment</h2>
          <div className="kv">
            <div>Booking date</div><div>{fmt.dateTime(s.bookingDate)}</div>
            {s.expectedDeliveryAt && <><div>Expected delivery</div><div>{fmt.date(s.expectedDeliveryAt)} <span className="muted">({s.tatDays} day TAT)</span></div></>}
            {s.productCode && <><div>Product</div><div>{s.productCode}</div></>}
            {(s.dispatchType || s.insuranceBy) && <><div>Dispatch / insurance</div><div>{[s.dispatchType, s.insuranceBy].filter(Boolean).join(' · ')}</div></>}
            <div>Customer</div><div>{s.customer.code} · {s.customer.name}</div>
            <div>Service</div><div>{s.service.code} · {s.service.name}</div>
            <div>Hub</div><div>{s.hub?.name ?? '–'}</div>
            <div>Type / payment</div><div>{s.docType} · {s.paymentMode}</div>
            <div>Reference</div><div>{s.referenceNo ?? '–'}</div>
            {s.clonedFromId && <><div>Cloned from</div><div><Link href={`/shipments/${s.clonedFromId}`}>original AWB</Link>{s.cloneReason ? ` · ${s.cloneReason}` : ''}</div></>}
            {s.poNumber && <><div>PO / project</div><div>{s.poNumber}{s.projectCode ? ` · ${s.projectCode}` : ''}</div></>}
            {s.commercialInvoiceNo && <><div>Commercial invoice</div><div>{s.commercialInvoiceNo}{s.commercialInvoiceDate ? ` · ${fmt.date(s.commercialInvoiceDate)}` : ''}</div></>}
            {s.ewayBillNo && <><div>E-way bill</div><div>{s.ewayBillNo}</div></>}
            {(s.mawbNo || s.forwardingNo2 || s.forwardingNo3) && <><div>MAWB / fwd. 2, 3</div><div>{[s.mawbNo, s.forwardingNo2, s.forwardingNo3].filter(Boolean).join(' · ')}</div></>}
            {(Number(s.codAmount) > 0 || Number(s.insuredValue) > 0) && <><div>COD / insured</div><div>{Number(s.codAmount) > 0 ? `COD ₹ ${fmt.money(s.codAmount)}` : ''}{Number(s.insuredValue) > 0 ? ` Insured ₹ ${fmt.money(s.insuredValue)}` : ''}</div></>}
            {s.pickupAt && <><div>Pickup</div><div>{fmt.dateTime(s.pickupAt)}</div></>}
            {s.appointmentAt && <><div>Appointment delivery</div><div>{fmt.dateTime(s.appointmentAt)}</div></>}
            {s.bookingExtra && Object.keys(s.bookingExtra).length > 0 && <><div>More details</div><div>{Object.entries(EXTRA_LABELS).filter(([k]) => s.bookingExtra[k] !== undefined && s.bookingExtra[k] !== '').map(([k, l]) => `${l}: ${s.bookingExtra[k] === true ? 'Yes' : /Date|From/.test(k) ? fmt.date(s.bookingExtra[k]) : s.bookingExtra[k]}`).join(' · ')}</div></>}
            {s.bookingExtra && <ExtrasView extra={s.bookingExtra} />}
            {s.isOda && <><div>Delivery area</div><div><span className="badge ON_HOLD">ODA</span> out of delivery area pincode</div></>}
            {s.alertEmails && <><div>Alert emails</div><div>{s.alertEmails}</div></>}
            {s.remarks && <><div>Remarks</div><div>{s.remarks}</div></>}
            {(s.exportType || s.csbForm) && <><div>Export</div><div>{[s.exportType, s.csbForm?.replace('_', '-'), s.incoterm, s.igstPaid ? 'IGST paid' : null].filter(Boolean).join(' · ')}</div></>}
            <div>Pieces</div><div>{s.pieces}</div>
            <div>Weight</div><div>Actual {Number(s.actualWeight)} · Vol {Number(s.volumetricWeight)} · <b>Chargeable {Number(s.chargeableWeight)} kg</b></div>
            {s.inScannedAt && <><div>In-scan</div><div>{fmt.dateTime(s.inScannedAt)} {s.inScanWeight ? `(${Number(s.inScanWeight)} kg)` : ''}</div></>}
            <div>Declared value</div><div>{s.currency} {fmt.money(s.declaredValue)}</div>
            <div>Contents</div><div>{s.contents ?? '–'}</div>
            <div>Bag / manifest</div><div>{s.bag ? <><Link href={`/bags/${s.bag.id}`}>{s.bag.bagNo}</Link>{s.bag.manifest && <> · <Link href={`/manifests/${s.bag.manifest.id}`}>{s.bag.manifest.manifestNo}</Link></>}</> : '–'}</div>
            <div>Invoice</div><div>{s.invoice ? <Link href={`/invoices/${s.invoice.id}`}>{s.invoice.invoiceNo}</Link> : 'Not billed'}</div>
            {s.deliveredAt && <><div>Delivered</div><div>{fmt.dateTime(s.deliveredAt)}{s.receiverName ? ` · received by ${s.receiverName}` : ''}</div></>}
          </div>
        </div>
        <BillingTabs s={s} setData={setData} reload={reload} />
      </div>
      <div className="grid2">
        <div className="panel"><h2>Shipper</h2><Addr a={s.shipper} /></div>
        <div className="panel"><h2>Consignee</h2><Addr a={s.consignee} /></div>
      </div>
      <div className="grid2">
        <div className="panel">
          <h2>Weight and boxes</h2>
          <WeightPanel s={s} onSaved={(x) => setData(x)} />
          <table>
            <thead><tr><th>#</th><th>L × B × H (cm)</th><th className="r">Boxes</th><th className="r">Weight / box</th><th className="r">Vol / box</th></tr></thead>
            <tbody>{s.boxes.map((b: any, i: number) => {
              // share of the AWB's volumetric weight (already worked out under its weight rule)
              const cm3 = (x: any) => Number(x.length) * Number(x.breadth) * Number(x.height);
              const total = s.boxes.reduce((t: number, x: any) => t + cm3(x) * (x.count ?? 1), 0);
              const vol = total ? (cm3(b) / total) * Number(s.volumetricWeight) : 0;
              return <tr key={b.id}><td>{i + 1}</td><td>{Number(b.length)} × {Number(b.breadth)} × {Number(b.height)}</td><td className="r">{b.count ?? 1}</td><td className="r">{Number(b.weight)} kg</td><td className={`r ${vol > Number(b.weight) ? 'vol-high' : ''}`}>{vol.toFixed(2)} kg</td></tr>;
            })}</tbody>
          </table>
          {s.items.length > 0 && (
            <>
              <h2 style={{ marginTop: 16 }}>Items</h2>
              <table>
                <thead><tr><th>Description</th><th>HS</th><th className="r">Qty</th><th className="r">Unit value</th></tr></thead>
                <tbody>{s.items.map((it: any) => <tr key={it.id}><td>{it.description}</td><td>{it.hsCode}</td><td className="r">{it.quantity}</td><td className="r">{fmt.money(it.unitValue)}</td></tr>)}</tbody>
              </table>
            </>
          )}
          {s.materials?.length > 0 && (
            <>
              <h2 style={{ marginTop: 16 }}>Inventory / material</h2>
              <table>
                <thead><tr><th>Inventory no.</th><th>Name</th><th>HS</th><th className="r">Qty</th><th className="r">Rate</th><th>GST</th><th className="r">IGST</th><th className="r">CGST</th><th className="r">SGST</th><th className="r">Amount</th></tr></thead>
                <tbody>{s.materials.map((m: any, i: number) => <tr key={i}><td>{m.inventoryNo ?? ''}</td><td>{m.name}</td><td>{m.hsCode ?? ''}</td><td className="r">{m.quantity}</td><td className="r">{fmt.money(m.unitRate)}</td><td>{m.gstType === 'NONE' ? '–' : `${m.gstType === 'IGST' ? 'IGST' : 'CGST+SGST'} ${m.taxPercent}%`}</td><td className="r">{fmt.money(m.igst)}</td><td className="r">{fmt.money(m.cgst)}</td><td className="r">{fmt.money(m.sgst)}</td><td className="r"><b>{fmt.money(m.amount)}</b></td></tr>)}</tbody>
              </table>
            </>
          )}
        </div>
        <div className="panel">
          <h2>Tracking</h2>
          {can('tracking:create') && s.status !== 'CANCELLED' && (
            <form className="row" onSubmit={addEvent} style={{ marginBottom: 12 }}>
              <label>Event<select value={ev.code} onChange={(e) => setEv({ ...ev, code: e.target.value })}>{EVENT_CODES.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label style={{ flex: 1 }}>Description<input required minLength={2} value={ev.description} onChange={(e) => setEv({ ...ev, description: e.target.value })} /></label>
              <label>Location<input value={ev.location} onChange={(e) => setEv({ ...ev, location: e.target.value })} style={{ width: 120 }} /></label>
              <button disabled={act.busy}>Add</button>
            </form>
          )}
          <ul className="timeline">
            {s.events.map((e: any) => (
              <li key={e.id}>
                <b>{e.description}</b> {e.location && <span className="muted">· {e.location}</span>}
                <br /><span className="muted">{fmt.dateTime(e.eventAt)} · {e.code} · {e.source.toLowerCase()}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <SplitAwb s={s} key={`split-${s.status}-${s.pieces}`} />
      {can('awb.vendor:edit') && (
        <div className="panel">
          <h2>Forwarding number (manual vendors)</h2>
          <form className="row" onSubmit={(e) => { e.preventDefault(); void act.run(async () => setData(await api(`/shipments/${s.id}/forwarding-no`, { method: 'PATCH', body: { forwardingNo: fwd } }))); }}>
            <label>Forwarding no.<input value={fwd} onChange={(e) => setFwd(e.target.value)} placeholder={s.forwardingNo ?? ''} required minLength={3} /></label>
            <button disabled={act.busy}>Save</button>
          </form>
        </div>
      )}
      <AwbTabs s={s} onSaved={(x) => setData(x)} />
      <History id={s.id} key={`${s.status}-${s.onHold}-${s.podPath}`} />
      {can('notifications:view') && <ShipmentAlerts shipmentId={s.id} />}
      {s.carrierLogs?.length > 0 && (
        <div className="panel">
          <h2>Carrier API log</h2>
          <table>
            <thead><tr><th>Time</th><th>Carrier</th><th>Operation</th><th>Result</th><th>ms</th></tr></thead>
            <tbody>
              {s.carrierLogs.map((l: any) => (
                <tr key={l.id}>
                  <td>{fmt.dateTime(l.createdAt)}</td><td>{l.carrier}</td><td>{l.operation}</td>
                  <td>{l.success ? 'OK' : <span style={{ color: 'var(--bad)' }}>{l.error}</span>}
                    <details><summary className="muted">request / response</summary><pre style={{ whiteSpace: 'pre-wrap', fontSize: 11 }}>{JSON.stringify({ request: l.request, response: l.response }, null, 2)}</pre></details>
                  </td>
                  <td>{l.durationMs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const EXTRA_LABELS: Record<string, string> = {
  isDraft: 'Draft', shipmentType: 'Shipment type', collectDateFrom: 'Collect from', tokenNo: 'Token no.', jobNo: 'Job no.', shippingBillNo: 'Shipping bill', shippingBillDate: 'SB date',
  pickupCount: 'Pickup count', entryNo: 'Entry no.', signatureRequired: 'Signature required', totalQuantity: 'Total qty', uspsNo: 'USPS no.', forwarder: 'Forwarder', runNo: 'Run no.',
  projectName: 'Project', estimateNo: 'Estimate no.', brand: 'Brand',
};

export default function ShipmentPage() {
  return (
    <Shell title="AWB">
      <Suspense><Detail /></Suspense>
    </Shell>
  );
}
