'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function RateCalculator() {
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const [f, setF] = useState({ customerId: '', destCountry: '', docType: 'NDOX', weight: '', l: '', b: '', h: '' });
  const [quotes, setQuotes] = useState<any[] | null>(null);
  const [vendorRows, setVendorRows] = useState<any[] | null>(null);
  const [mode, setMode] = useState<'customer' | 'vendor'>('customer');
  const act = useAction();
  const vendorView = can('awb.vendor:view');

  async function submit(e: FormEvent) {
    e.preventDefault();
    const boxes = f.l && f.b && f.h ? [{ length: +f.l, breadth: +f.b, height: +f.h, weight: +f.weight || 0 }] : [];
    const common = { destCountry: f.destCountry, docType: f.docType, actualWeight: f.weight ? +f.weight : undefined, boxes };
    if (mode === 'vendor') {
      const r = await act.run(() => api('/rates/vendor-compare', { body: common }));
      if (r) setVendorRows(r);
      return;
    }
    const r = await act.run(() => api('/rates/quote', { body: { customerId: f.customerId, ...common } }));
    if (r) setQuotes(r);
  }

  return (
    <Shell title="Rate calculator">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Rate calculator</h1>
        <div className="spacer" />
        {vendorView && (
          <div className="seg">
            <button type="button" className={mode === 'customer' ? 'on' : ''} onClick={() => setMode('customer')}>Customer rates</button>
            <button type="button" className={mode === 'vendor' ? 'on' : ''} onClick={() => setMode('vendor')}>Vendor rates side by side</button>
          </div>
        )}
      </div>
      <form className="panel row" onSubmit={submit}>
        {mode === 'customer' && <label>Customer<select value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value })} required><option value="">Select…</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>}
        <label>Destination country<input value={f.destCountry} maxLength={2} minLength={2} required onChange={(e) => setF({ ...f, destCountry: e.target.value.toUpperCase() })} style={{ width: 80 }} placeholder="AU" /></label>
        <label>Type<select value={f.docType} onChange={(e) => setF({ ...f, docType: e.target.value })}><option value="NDOX">Non-doc</option><option value="DOX">Document</option></select></label>
        <label>Weight (kg)<input type="number" step="0.01" min="0" value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} style={{ width: 100 }} /></label>
        <label>L × B × H (cm, optional)
          <span className="row" style={{ gap: 4 }}>
            {(['l', 'b', 'h'] as const).map((k) => <input key={k} type="number" min="0" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} style={{ width: 70 }} />)}
          </span>
        </label>
        <button className="primary" disabled={act.busy}>Get rates</button>
      </form>
      <ErrorBox error={act.error} />
      {mode === 'vendor' && vendorRows && (
        <div className="panel">
          <table className="dense">
            <thead><tr><th>#</th><th>Vendor</th><th>Service</th><th className="r">Chg Wt</th><th className="r">Freight</th><th className="r">FSC %</th><th className="r">FSC</th><th className="r">Other</th><th className="r">Total (excl. GST)</th><th className="r">Per kg</th><th className="r">vs cheapest</th></tr></thead>
            <tbody>
              {vendorRows.map((r, i) => {
                const best = Number(vendorRows.find((x) => x.total)?.total ?? 0);
                return (
                  <tr key={r.contractId} className={i === 0 && r.total ? 'ok' : ''}>
                    <td>{i + 1}</td><td>{r.vendor.code} <span className="muted">{r.vendor.name}</span></td><td>{r.serviceCode}</td><td className="r">{Number(r.chargeableWeight)}</td>
                    {r.total ? (
                      <><td className="r">{fmt.money(r.freight)}</td><td className="r">{Number(r.fscPercent)}</td><td className="r">{fmt.money(r.fuelSurcharge)}</td><td className="r">{fmt.money(r.otherCharges)}</td><td className="r"><b>{fmt.money(r.total)}</b></td><td className="r">{fmt.money(r.perKg)}</td><td className="r">{Number(r.total) > best ? `+${fmt.money(Number(r.total) - best)}` : '–'}</td></>
                    ) : <td colSpan={7} className="muted">{r.error}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!vendorRows.length && <p className="muted">No vendor rate contract for this destination.</p>}
        </div>
      )}
      {mode === 'customer' && quotes && (
        <div className="panel">
          <table>
            <thead><tr><th>Service</th><th className="r">Chg Wt</th><th className="r">Freight</th><th className="r">FSC</th><th className="r">Other</th><th className="r">Sale (excl. GST)</th>{can('awb.vendor:view') && <><th className="r">Purchase</th><th className="r">Margin</th></>}</tr></thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.serviceId}>
                  <td>{q.serviceCode} <span className="muted">{q.serviceName}</span></td>
                  <td className="r">{Number(q.weights.chargeableWeight)}</td>
                  {q.sale ? <><td className="r">{fmt.money(q.sale.freight)}</td><td className="r">{fmt.money(q.sale.fuelSurcharge)}</td><td className="r">{fmt.money(q.sale.otherCharges)}</td><td className="r"><b>{fmt.money(q.sale.taxableAmount)}</b></td></> : <td colSpan={4} className="muted">{q.error}</td>}
                  {can('awb.vendor:view') && <><td className="r">{q.purchase ? fmt.money(q.purchase.taxableAmount) : '–'}</td><td className="r">{q.sale && q.purchase ? fmt.money(Number(q.sale.taxableAmount) - Number(q.purchase.taxableAmount)) : '–'}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
