'use client';

import { FormEvent, useState } from 'react';
import HistoryButton from '@/components/History';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

type Slab = { fromWeight: string; toWeight: string; type: string; rate: string; step: string };
const XKEYS = ['productCode', 'originHubId', 'originZoneId', 'originStates', 'destStates', 'destCities', 'destPincodes', 'destHubCode', 'contractType', 'weightUnit', 'calcMethod', 'tatDays', 'airline', 'flightNo', 'incoterm', 'remarks', 'notes'] as const;
type X = Record<(typeof XKEYS)[number], string>;
const blankX: X = Object.fromEntries(XKEYS.map((k) => [k, k === 'weightUnit' ? 'KG' : ''])) as X;
const blank = { name: '', kind: 'CUSTOMER', customerId: '', vendorId: '', serviceId: '', destZoneId: '', basis: 'WEIGHT', minFreight: '0', fscPercent: '', effectiveFrom: new Date().toISOString().slice(0, 10), effectiveTo: '' };

export default function Contracts() {
  const list = useApi<any[]>('/rates/contracts');
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const services = useApi<any[]>('/services');
  const zones = useApi<any[]>('/zones');
  const [f, setF] = useState(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const [slabs, setSlabs] = useState<Slab[]>([{ fromWeight: '0', toWeight: '0.5', type: 'FLAT', rate: '', step: '0.5' }]);
  const [showForm, setShowForm] = useState(false);
  const [x, setX] = useState<X>(blankX);
  const hubs = useApi<any[]>('/hubs');
  const products = useApi<any[]>('/masters/product/options');
  const sx = (k: keyof X) => (e: { target: { value: string } }) => setX({ ...x, [k]: e.target.value });
  const act = useAction();

  async function edit(id: string) {
    const c = await act.run(() => api(`/rates/contracts/${id}`));
    if (!c) return;
    setEditId(id);
    setShowForm(true);
    setF({ name: c.name, kind: c.kind, customerId: c.customerId ?? '', vendorId: c.vendorId ?? '', serviceId: c.serviceId, destZoneId: c.destZoneId, basis: c.basis, minFreight: String(Number(c.minFreight)), fscPercent: c.fscPercent === null ? '' : String(Number(c.fscPercent)), effectiveFrom: c.effectiveFrom.slice(0, 10), effectiveTo: c.effectiveTo ? c.effectiveTo.slice(0, 10) : '' });
    setX(Object.fromEntries(XKEYS.map((k) => [k, c[k] === null || c[k] === undefined ? (k === 'weightUnit' ? 'KG' : '') : String(c[k])])) as X);
    setSlabs(c.slabs.map((s: any) => ({ fromWeight: String(Number(s.fromWeight)), toWeight: String(Number(s.toWeight)), type: s.type, rate: String(Number(s.rate)), step: String(Number(s.step)) })));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const service = services.data?.find((s) => s.id === f.serviceId);
    const body = {
      ...f,
      customerId: f.kind === 'CUSTOMER' && f.customerId ? f.customerId : null,
      vendorId: f.kind === 'VENDOR' ? service?.vendorId : null,
      minFreight: Number(f.minFreight || 0),
      fscPercent: f.fscPercent === '' ? null : Number(f.fscPercent),
      effectiveTo: f.effectiveTo || null,
      ...Object.fromEntries(XKEYS.map((k) => [k, x[k] === '' ? null : x[k]])),
      weightUnit: x.weightUnit || 'KG',
      tatDays: x.tatDays === '' ? null : Number(x.tatDays),
      slabs: slabs.map((s) => ({ fromWeight: +s.fromWeight, toWeight: +s.toWeight, type: s.type, rate: +s.rate, step: s.type === 'ADDITIONAL' ? +s.step : undefined })),
      charges: [],
    };
    const r = await act.run(() => (editId ? api(`/rates/contracts/${editId}`, { method: 'PATCH', body }) : api('/rates/contracts', { body })));
    if (r) {
      setShowForm(false);
      setEditId(null);
      setF(blank);
      setX(blankX);
      await list.reload();
    }
  }

  const setSlab = (i: number, k: keyof Slab, v: string) => setSlabs(slabs.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const addSlab = () => {
    const last = slabs[slabs.length - 1];
    setSlabs([...slabs, { fromWeight: last?.toWeight ?? '0', toWeight: '', type: 'ADDITIONAL', rate: '', step: '0.5' }]);
  };

  return (
    <Shell title="Rate contracts">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Rate contracts</h1>
        <div className="spacer" />
        {can('contracts:create') && <button className="primary" onClick={() => { setShowForm(true); setEditId(null); setF(blank); setX(blankX); }}>New contract</button>}
      </div>
      <ErrorBox error={act.error || list.error} />
      {showForm && (
        <form className="panel" onSubmit={save}>
          <h2>{editId ? 'Edit contract' : 'New contract'}</h2>
          <div className="grid4">
            <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
            <label>Kind<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} disabled={!!editId}><option value="CUSTOMER">Sale (customer)</option><option value="VENDOR">Purchase (vendor)</option></select></label>
            {f.kind === 'CUSTOMER' && <label>Customer (blank = general tariff)<select value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value })}><option value="">General tariff</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>}
            <label>Service<select value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.target.value })} required><option value="">Select…</option>{services.data?.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}</select></label>
            <label>Destination zone<select value={f.destZoneId} onChange={(e) => setF({ ...f, destZoneId: e.target.value })} required><option value="">Select…</option>{zones.data?.map((z) => <option key={z.id} value={z.id}>{z.code} · {z.name}</option>)}</select></label>
            <label>Basis<select value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}><option value="WEIGHT">Weight-wise</option><option value="BOX">Box-wise</option></select></label>
            <label>Minimum freight<input type="number" min="0" step="0.01" value={f.minFreight} onChange={(e) => setF({ ...f, minFreight: e.target.value })} /></label>
            <label>FSC % (blank = vendor FSC)<input type="number" min="0" step="0.01" value={f.fscPercent} onChange={(e) => setF({ ...f, fscPercent: e.target.value })} /></label>
            <label>Effective from<input type="date" value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} required /></label>
            <label>Effective to<input type="date" value={f.effectiveTo} onChange={(e) => setF({ ...f, effectiveTo: e.target.value })} /></label>
            <label>Contract type<select value={x.contractType} onChange={sx('contractType')}><option value="">Normal</option><option value="SPECIAL">Special</option><option value="SPOT">Spot</option><option value="PROMO">Promo</option></select></label>
            <label>Weight unit<select value={x.weightUnit} onChange={sx('weightUnit')}><option value="KG">KG</option><option value="LB">LB</option></select></label>
            <label>Calculation method<select value={x.calcMethod} onChange={sx('calcMethod')}><option value="">Slab-wise</option><option value="PER_KG">Per kg</option><option value="FLAT">Flat</option><option value="BOX">Box-wise</option></select></label>
            <label>TAT (days)<input type="number" min={0} value={x.tatDays} onChange={sx('tatDays')} /></label>
          </div>
          <h2 style={{ marginTop: 12 }}>Applies to (blank = any)</h2>
          <div className="grid4">
            <label>Product<select value={x.productCode} onChange={sx('productCode')}><option value="">Any</option>{(products.data ?? []).map((p: any) => <option key={p.id} value={p.code}>{p.code} · {p.name}</option>)}</select></label>
            <label>Origin hub<select value={x.originHubId} onChange={sx('originHubId')}><option value="">Any</option>{(hubs.data ?? []).map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
            <label>Origin zone<select value={x.originZoneId} onChange={sx('originZoneId')}><option value="">Any</option>{zones.data?.map((z) => <option key={z.id} value={z.id}>{z.code}</option>)}</select></label>
            <label>Origin states<input placeholder="comma separated" value={x.originStates} onChange={sx('originStates')} /></label>
            <label>Destination states<input placeholder="comma separated" value={x.destStates} onChange={sx('destStates')} /></label>
            <label>Destination cities<input placeholder="comma separated" value={x.destCities} onChange={sx('destCities')} /></label>
            <label>Destination pincodes<input placeholder="comma separated" value={x.destPincodes} onChange={sx('destPincodes')} /></label>
            <label>Destination hub code<input value={x.destHubCode} onChange={sx('destHubCode')} /></label>
          </div>
          {f.kind === 'CUSTOMER' && (
            <div className="grid4" style={{ marginTop: 8 }}>
              <label>Airline<input value={x.airline} onChange={sx('airline')} /></label>
              <label>Flight<input value={x.flightNo} onChange={sx('flightNo')} /></label>
              <label>Incoterm<input value={x.incoterm} onChange={(e) => setX({ ...x, incoterm: e.target.value.toUpperCase() })} /></label>
              <label>Notes<input value={x.notes} onChange={sx('notes')} /></label>
            </div>
          )}
          <label style={{ marginTop: 8 }}>Remarks<input value={x.remarks} onChange={sx('remarks')} /></label>
          <h2 style={{ marginTop: 16 }}>Slabs</h2>
          <p className="muted">FLAT = fixed price in the slab · PER_KG = rate × weight · ADDITIONAL = price at slab start + rate for every step (e.g. 0.5 kg).</p>
          <table>
            <thead><tr><th>Above (kg)</th><th>Up to (kg)</th><th>Type</th><th>Rate</th><th>Step (kg)</th><th></th></tr></thead>
            <tbody>
              {slabs.map((s, i) => (
                <tr key={i}>
                  <td><input type="number" step="0.001" min="0" value={s.fromWeight} onChange={(e) => setSlab(i, 'fromWeight', e.target.value)} style={{ width: 90 }} required /></td>
                  <td><input type="number" step="0.001" min="0" value={s.toWeight} onChange={(e) => setSlab(i, 'toWeight', e.target.value)} style={{ width: 90 }} required /></td>
                  <td><select value={s.type} onChange={(e) => setSlab(i, 'type', e.target.value)}><option>FLAT</option><option>ADDITIONAL</option><option>PER_KG</option></select></td>
                  <td><input type="number" step="0.01" min="0" value={s.rate} onChange={(e) => setSlab(i, 'rate', e.target.value)} style={{ width: 110 }} required /></td>
                  <td>{s.type === 'ADDITIONAL' && <input type="number" step="0.001" min="0.001" value={s.step} onChange={(e) => setSlab(i, 'step', e.target.value)} style={{ width: 80 }} />}</td>
                  <td>{slabs.length > 1 && <button type="button" className="link" onClick={() => setSlabs(slabs.filter((_, j) => j !== i))}>Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 10 }}>
            <button type="button" onClick={addSlab}>Add slab</button>
            <div className="spacer" />
            <button type="button" onClick={() => setShowForm(false)}>Close</button>
            <button className="primary" disabled={act.busy}>Save contract</button>
          </div>
        </form>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>Name</th><th>Kind</th><th>Customer / vendor</th><th>Service</th><th>Zone</th><th>Basis</th><th className="r">Min freight</th><th>Effective</th><th></th></tr></thead>
          <tbody>
            {list.data?.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td><td>{c.kind === 'CUSTOMER' ? 'Sale' : 'Purchase'}</td>
                <td>{c.customer?.name ?? c.vendor?.name ?? <span className="muted">General tariff</span>}</td>
                <td>{c.service.code}</td><td>{c.destZone.code}</td><td>{c.basis}</td><td className="r">{fmt.money(c.minFreight)}</td>
                <td>{fmt.date(c.effectiveFrom)}{c.effectiveTo ? ` – ${fmt.date(c.effectiveTo)}` : ' onwards'}</td>
                <td className="nowrap">{can('contracts:update') && <button className="link" onClick={() => edit(c.id)}>Edit</button>}<HistoryButton entity="contract" id={c.id} title={`Contract ${c.name ?? ''}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
