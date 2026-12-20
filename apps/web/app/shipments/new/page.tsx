'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';
import { Addr, AddressFields, BoxRow, clean, emptyAddr, ItemRow, volKg } from '@/components/booking';

export default function NewBooking() {
  const router = useRouter();
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500&active=true');
  const services = useApi<any[]>('/services');
  const hubs = useApi<any[]>('/hubs');
  const [customerId, setCustomerId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [hubId, setHubId] = useState('');
  const [docType, setDocType] = useState<'NDOX' | 'DOX'>('NDOX');
  const [referenceNo, setReferenceNo] = useState('');
  const [awbNo, setAwbNo] = useState('');
  const [shipper, setShipper] = useState<Addr>(emptyAddr('IN'));
  const [consignee, setConsignee] = useState<Addr>(emptyAddr());
  const [boxes, setBoxes] = useState<BoxRow[]>([{ pcs: '1', length: '', breadth: '', height: '', weight: '' }]);
  const [actualWeight, setActualWeight] = useState('');
  const [items, setItems] = useState<ItemRow[]>([{ description: '', hsCode: '', quantity: '1', unitValue: '' }]);
  const [declaredValue, setDeclaredValue] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [paymentMode, setPaymentMode] = useState('CREDIT');
  const [bookWithCarrier, setBookWithCarrier] = useState(false);
  const [quotes, setQuotes] = useState<any[] | null>(null);
  const quote = useAction();
  const save = useAction();

  // Prefill shipper from the customer master.
  useEffect(() => {
    const c = customers.data?.items.find((x) => x.id === customerId);
    if (c) setShipper((s) => ({ ...s, name: s.name || c.contactPerson || c.name, company: c.name, phone: s.phone || c.phone || '', email: s.email || c.email || '', line1: s.line1 || c.address || '', city: s.city || c.city || '', state: s.state || c.state || '', pincode: s.pincode || c.pincode || '', taxId: s.taxId || c.gstin || '' }));
  }, [customerId, customers.data]);

  // Each dimension row is "pcs" boxes of the same size and weight.
  const boxBody = () =>
    boxes
      .filter((b) => b.weight || b.length)
      .flatMap((b) => Array.from({ length: Math.max(1, Math.min(999, Math.floor(Number(b.pcs) || 1))) }, () => ({ length: Number(b.length || 0), breadth: Number(b.breadth || 0), height: Number(b.height || 0), weight: Number(b.weight || 0) })));
  const pcsOf = (b: BoxRow) => Math.max(1, Math.floor(Number(b.pcs) || 1));
  const tot = boxes.reduce((t, b) => ({ pcs: t.pcs + (b.length || b.weight ? pcsOf(b) : 0), wt: t.wt + pcsOf(b) * (Number(b.weight) || 0), vol: t.vol + pcsOf(b) * volKg(b) }), { pcs: 0, wt: 0, vol: 0 });
  const r2 = (n: number) => Math.round(n * 100) / 100;

  async function getQuotes() {
    if (!customerId || consignee.country.length !== 2) return quote.setError('Select customer and consignee country first');
    const r = await quote.run(() => api('/rates/quote', { body: { customerId, destCountry: consignee.country, docType, boxes: boxBody(), actualWeight: actualWeight ? Number(actualWeight) : undefined } }));
    if (r) setQuotes(r);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = {
      awbNo: awbNo || undefined,
      customerId,
      serviceId,
      hubId: hubId || undefined,
      docType,
      referenceNo: referenceNo || undefined,
      shipper: clean(shipper),
      consignee: clean(consignee),
      boxes: boxBody(),
      actualWeight: actualWeight ? Number(actualWeight) : undefined,
      items: items.filter((i) => i.description).map((i) => ({ description: i.description, hsCode: i.hsCode || undefined, quantity: Number(i.quantity || 1), unitValue: Number(i.unitValue || 0) })),
      declaredValue: Number(declaredValue || 0),
      currency,
      contents: items.map((i) => i.description).filter(Boolean).join(', ') || undefined,
      paymentMode,
      bookWithCarrier,
    };
    const r = await save.run(() => api('/shipments', { body }));
    if (r) router.push(`/shipments/${r.awbNo}${r.carrierError ? '?carrierError=' + encodeURIComponent(r.carrierError) : ''}`);
  }

  const setBox = (i: number, k: keyof BoxRow, v: string) => setBoxes(boxes.map((b, j) => (j === i ? { ...b, [k]: v } : b)));
  const setItem = (i: number, k: keyof ItemRow, v: string) => setItems(items.map((b, j) => (j === i ? { ...b, [k]: v } : b)));

  return (
    <Shell title="New booking">
      <h1>New booking</h1>
      <form className="booking" onSubmit={submit}>
        <ErrorBox error={customers.error || services.error} />
        <div className="panel sec tone-blue">
          <h2>Booking details</h2>
          <div className="grid4">
            <label>Customer *
              <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
                <option value="">Select…</option>
                {customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
            </label>
            <label>Service *
              <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} required>
                <option value="">Select…</option>
                {services.data?.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
              </select>
            </label>
            <label>Hub
              <select value={hubId} onChange={(e) => setHubId(e.target.value)}>
                <option value="">–</option>
                {hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code} · {h.name}</option>)}
              </select>
            </label>
            <label>Type<select value={docType} onChange={(e) => setDocType(e.target.value as 'DOX' | 'NDOX')}><option value="NDOX">Non-document</option><option value="DOX">Document</option></select></label>
            <label>AWB no. (blank = auto)<input value={awbNo} onChange={(e) => setAwbNo(e.target.value.toUpperCase())} /></label>
            <label>Reference no.<input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} /></label>
            <label>Payment<select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}><option>CREDIT</option><option>CASH</option><option>TOPAY</option></select></label>
          </div>
        </div>
        <div className="grid2">
          <AddressFields title="Shipper" value={shipper} onChange={setShipper} tone="tone-teal" />
          <AddressFields title="Consignee" value={consignee} onChange={setConsignee} tone="tone-violet" />
        </div>
        <div className="panel sec tone-orange">
          <h2>Weight & boxes</h2>
          <table className="dims">
            <thead><tr><th>#</th><th>Pcs</th><th>Length</th><th>Breadth</th><th>Height</th><th>Wt / pc (kg)</th><th className="r">Vol wt</th><th className="r">Actual wt</th><th></th></tr></thead>
            <tbody>
              {boxes.map((b, i) => (
                <tr key={i}>
                  <td className="muted">{i + 1}</td>
                  <td><input type="number" min="1" step="1" value={b.pcs ?? '1'} onChange={(e) => setBox(i, 'pcs', e.target.value)} /></td>
                  {(['length', 'breadth', 'height', 'weight'] as const).map((k) => (
                    <td key={k}><input type="number" step="0.01" min="0" placeholder={k === 'weight' ? 'kg' : 'cm'} value={b[k]} onChange={(e) => setBox(i, k, e.target.value)} /></td>
                  ))}
                  <td className="r">{volKg(b) ? r2(volKg(b) * pcsOf(b)) : '–'}</td>
                  <td className="r">{Number(b.weight) ? r2(Number(b.weight) * pcsOf(b)) : '–'}</td>
                  <td>{boxes.length > 1 && <button type="button" className="link" onClick={() => setBoxes(boxes.filter((_, j) => j !== i))}>Remove</button>}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td></td><td>{tot.pcs}</td><td colSpan={4} className="muted">pieces · volumetric = L × B × H ÷ 5000</td><td className="r">{r2(tot.vol)}</td><td className="r">{r2(tot.wt)}</td><td></td></tr>
            </tfoot>
          </table>
          <div className="row" style={{ marginTop: 10 }}>
            <button type="button" onClick={() => setBoxes([...boxes, { pcs: '1', length: '', breadth: '', height: '', weight: '' }])}>+ Add dimension</button>
            <label>Total actual weight (kg, optional)<input type="number" step="0.01" min="0" value={actualWeight} onChange={(e) => setActualWeight(e.target.value)} style={{ width: 140 }} /></label>
            <span className="chg-hint">Chargeable approx. <b>{r2(Math.max(tot.vol, Number(actualWeight) || tot.wt))} kg</b></span>
          </div>
        </div>
        <div className="panel sec tone-green">
          <h2>Contents</h2>
          <table>
            <thead><tr><th>Description</th><th>HS code</th><th>Qty</th><th>Unit value</th><th></th></tr></thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i}>
                  <td><input value={it.description} onChange={(e) => setItem(i, 'description', e.target.value)} style={{ width: '100%' }} /></td>
                  <td><input value={it.hsCode} onChange={(e) => setItem(i, 'hsCode', e.target.value)} style={{ width: 110 }} /></td>
                  <td><input type="number" min="1" value={it.quantity} onChange={(e) => setItem(i, 'quantity', e.target.value)} style={{ width: 70 }} /></td>
                  <td><input type="number" min="0" step="0.01" value={it.unitValue} onChange={(e) => setItem(i, 'unitValue', e.target.value)} style={{ width: 110 }} /></td>
                  <td>{items.length > 1 && <button type="button" className="link" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 8 }}>
            <button type="button" onClick={() => setItems([...items, { description: '', hsCode: '', quantity: '1', unitValue: '' }])}>+ Add item</button>
            <label>Declared value<input type="number" min="0" step="0.01" value={declaredValue} onChange={(e) => setDeclaredValue(e.target.value)} style={{ width: 140 }} /></label>
            <label>Currency<input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} style={{ width: 80 }} /></label>
          </div>
        </div>
        <div className="panel sec tone-pink">
          <div className="row">
            <h2 style={{ margin: 0 }}>Rates</h2>
            <button type="button" onClick={getQuotes} disabled={quote.busy}>{quote.busy ? 'Calculating…' : 'Compare service rates'}</button>
          </div>
          <ErrorBox error={quote.error} />
          {quotes && (
            <table style={{ marginTop: 10 }}>
              <thead><tr><th>Service</th><th className="r">Chg Wt</th><th className="r">Freight</th><th className="r">FSC</th><th className="r">Other</th><th className="r">Total (excl. GST)</th>{can('awb.vendor:view') && <th className="r">Purchase</th>}<th></th></tr></thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.serviceId}>
                    <td>{q.serviceCode} <span className="muted">{q.serviceName}</span></td>
                    <td className="r">{Number(q.weights.chargeableWeight)}</td>
                    {q.sale ? (
                      <>
                        <td className="r">{fmt.money(q.sale.freight)}</td>
                        <td className="r">{fmt.money(q.sale.fuelSurcharge)}</td>
                        <td className="r">{fmt.money(q.sale.otherCharges)}</td>
                        <td className="r"><b>{fmt.money(q.sale.taxableAmount)}</b></td>
                      </>
                    ) : (
                      <td colSpan={4} className="muted">{q.error}</td>
                    )}
                    {can('awb.vendor:view') && <td className="r">{q.purchase ? fmt.money(q.purchase.taxableAmount) : '–'}</td>}
                    <td>{q.sale && <button type="button" className="link" onClick={() => setServiceId(q.serviceId)}>{serviceId === q.serviceId ? 'Selected' : 'Use'}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <ErrorBox error={save.error} />
        <div className="row save-bar" style={{ marginBottom: 40 }}>
          {can('awb:carrier_book') && (
            <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6, color: 'var(--text)' }}>
              <input type="checkbox" checked={bookWithCarrier} onChange={(e) => setBookWithCarrier(e.target.checked)} /> Also book with carrier API now
            </label>
          )}
          <div className="spacer" />
          <button className="primary" disabled={save.busy}>{save.busy ? 'Saving…' : 'Save booking'}</button>
        </div>
      </form>
    </Shell>
  );
}
