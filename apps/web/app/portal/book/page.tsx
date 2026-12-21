'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { Addr, AddressFields, BoxRow, clean, emptyAddr, ItemRow } from '@/components/booking';
import PortalShell from '@/components/PortalShell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, fmt } from '@/lib/api';

const emptyBox: BoxRow = { length: '', breadth: '', height: '', weight: '' };

export default function PortalBook() {
  const router = useRouter();
  const services = useApi<any[]>('/portal/services');
  const me = useApi<any>('/portal/me');
  const dutyOption = !!me.data?.features?.dutyOption;
  const [incoterm, setIncoterm] = useState<'' | 'DAP' | 'DDP'>('');
  const [docType, setDocType] = useState<'NDOX' | 'DOX'>('NDOX');
  const [referenceNo, setReferenceNo] = useState('');
  const [spotRequestNo, setSpotRequestNo] = useState(() => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('spot') ?? ''));
  const [shipper, setShipper] = useState<Addr>(emptyAddr('IN'));
  const [consignee, setConsignee] = useState<Addr>(emptyAddr());
  const [boxes, setBoxes] = useState<BoxRow[]>([{ ...emptyBox }]);
  const [items, setItems] = useState<ItemRow[]>([{ description: '', hsCode: '', quantity: '1', unitValue: '' }]);
  const [declaredValue, setDeclaredValue] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [serviceId, setServiceId] = useState('');
  const [quotes, setQuotes] = useState<any[] | null>(null);
  const quote = useAction();
  const save = useAction();

  const boxBody = () => boxes.filter((b) => Number(b.weight) > 0).map((b) => ({ length: Number(b.length || 0), breadth: Number(b.breadth || 0), height: Number(b.height || 0), weight: Number(b.weight) }));
  const setBox = (i: number, k: keyof BoxRow, v: string) => { setBoxes(boxes.map((b, j) => (j === i ? { ...b, [k]: v } : b))); setQuotes(null); };
  const setItem = (i: number, k: keyof ItemRow, v: string) => setItems(items.map((b, j) => (j === i ? { ...b, [k]: v } : b)));

  async function getQuotes() {
    if (consignee.country.length !== 2) return quote.setError('Enter the consignee country (2 letters) first.');
    if (!boxBody().length) return quote.setError('Enter the weight of at least one box first.');
    const r = await quote.run(() => api<any[]>('/portal/quote', { body: { destCountry: consignee.country, docType, boxes: boxBody() } }));
    if (r) {
      setQuotes(r);
      if (r.length && !r.some((q) => q.serviceId === serviceId)) setServiceId(r[0].serviceId);
      if (!r.length) quote.setError('No rate is set up for this destination yet. Please call us for a quote.');
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = {
      serviceId, docType, referenceNo: referenceNo || undefined,
      spotRequestNo: spotRequestNo || undefined,
      shipper: clean(shipper), consignee: clean(consignee), boxes: boxBody(),
      items: items.filter((i) => i.description).map((i) => ({ description: i.description, hsCode: i.hsCode || undefined, quantity: Number(i.quantity || 1), unitValue: Number(i.unitValue || 0) })),
      declaredValue: Number(declaredValue || 0), currency,
      incoterm: dutyOption && incoterm ? incoterm : undefined,
      contents: items.map((i) => i.description).filter(Boolean).join(', ') || undefined,
    };
    const r = await save.run(() => api('/portal/shipments', { body }));
    if (r) router.push(`/portal/shipments/${r.awbNo}?booked=1`);
  }

  const chosen = quotes?.find((q) => q.serviceId === serviceId);
  return (
    <PortalShell title="Book shipment">
      <h1>Book a shipment</h1>
      <form onSubmit={submit}>
        <div className="grid2">
          <AddressFields title="From (shipper)" value={shipper} onChange={setShipper} />
          <AddressFields title="To (consignee)" value={consignee} onChange={(a) => { setConsignee(a); if (a.country !== consignee.country) setQuotes(null); }} />
        </div>
        <div className="panel">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Boxes</h2>
            <label>Type<select value={docType} onChange={(e) => { setDocType(e.target.value as 'DOX' | 'NDOX'); setQuotes(null); }}><option value="NDOX">Parcel (non-document)</option><option value="DOX">Document</option></select></label>
            <label>Your reference<input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} placeholder="Order no. etc." /></label>
            <label>Spot rate no. (accepted quote)<input value={spotRequestNo} onChange={(e) => setSpotRequestNo(e.target.value.toUpperCase())} placeholder="SR000001" /></label>
          </div>
          <table>
            <thead><tr><th>#</th><th>Length (cm)</th><th>Breadth (cm)</th><th>Height (cm)</th><th>Weight (kg) *</th><th></th></tr></thead>
            <tbody>
              {boxes.map((b, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  {(['length', 'breadth', 'height', 'weight'] as const).map((k) => (
                    <td key={k}><input type="number" step="0.01" min="0" value={b[k]} onChange={(e) => setBox(i, k, e.target.value)} style={{ width: 110 }} /></td>
                  ))}
                  <td>{boxes.length > 1 && <button type="button" className="link" onClick={() => { setBoxes(boxes.filter((_, j) => j !== i)); setQuotes(null); }}>Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 8 }}><button type="button" onClick={() => setBoxes([...boxes, { ...emptyBox }])}>Add box</button></div>
        </div>
        <div className="panel">
          <h2>What is inside</h2>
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
            <button type="button" onClick={() => setItems([...items, { description: '', hsCode: '', quantity: '1', unitValue: '' }])}>Add item</button>
            <label>Declared value<input type="number" min="0" step="0.01" value={declaredValue} onChange={(e) => setDeclaredValue(e.target.value)} style={{ width: 140 }} /></label>
            <label>Currency<input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} style={{ width: 80 }} /></label>
            {dutyOption && (
              <label>Duties & taxes paid by<select value={incoterm} onChange={(e) => setIncoterm(e.target.value as '' | 'DAP' | 'DDP')}>
                <option value="">As agreed with us</option><option value="DAP">Receiver (DAP)</option><option value="DDP">Shipper / you (DDP)</option>
              </select></label>
            )}
          </div>
        </div>
        <div className="panel">
          <div className="row">
            <h2 style={{ margin: 0 }}>Choose service</h2>
            <button type="button" onClick={getQuotes} disabled={quote.busy}>{quote.busy ? 'Checking…' : 'Show prices'}</button>
            <span className="muted">{services.data ? `${services.data.length} services available to you` : ''}</span>
          </div>
          <ErrorBox error={quote.error} />
          {quotes && quotes.length > 0 && (
            <table style={{ marginTop: 10 }}>
              <thead><tr><th></th><th>Service</th><th className="r">Chargeable wt (kg)</th><th className="r">Freight</th><th className="r">Fuel</th><th className="r">Other</th><th className="r">Price (excl. GST)</th></tr></thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.serviceId} className={`quote-pick ${q.serviceId === serviceId ? 'on' : ''}`} onClick={() => setServiceId(q.serviceId)}>
                    <td><input type="radio" name="svc" checked={q.serviceId === serviceId} onChange={() => setServiceId(q.serviceId)} /></td>
                    <td>{q.serviceName}</td>
                    <td className="r">{Number(q.weights.chargeableWeight)}</td>
                    {q.sale ? <><td className="r">{fmt.money(q.sale.freight)}</td><td className="r">{fmt.money(q.sale.fuelSurcharge)}</td><td className="r">{fmt.money(q.sale.otherCharges)}</td>
                    <td className="r"><b>₹ {fmt.money(q.sale.taxableAmount)}</b></td></> : <td className="r muted" colSpan={4}>Price on invoice</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <ErrorBox error={save.error} />
        <div className="row" style={{ marginBottom: 40 }}>
          <span className="muted">Billed to your account on credit. GST is added on the invoice.</span>
          <div className="spacer" />
          <button className="primary" disabled={save.busy || !chosen}>{save.busy ? 'Booking…' : chosen ? `Book with ${chosen.serviceName}` : 'Show prices to book'}</button>
        </div>
      </form>
    </PortalShell>
  );
}
