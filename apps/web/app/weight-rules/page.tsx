'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

type Rule = {
  id: string; customerId: string | null; serviceId: string | null; docType: string; volumetricDivisor: number | null; rounding: string | null; multiplier: string;
  volDiscountPercent: string; halfWeight: boolean; lineWise: boolean; minWeight: string | null; active: boolean; note: string | null;
  customer?: { code: string; name: string } | null; service?: { code: string; name: string; volumetricDivisor: number; weightRounding: string } | null;
};
const blank = { customerId: '', serviceId: '', docType: 'ALL', volumetricDivisor: '', rounding: '', multiplier: '1', volDiscountPercent: '0', halfWeight: false, lineWise: false, minWeight: '', active: true, note: '' };
type F = typeof blank;
const opt = (v: string) => (v.trim() === '' ? null : Number(v));

/** Weight rules (ITD "CFT contract"): how chargeable weight is worked out for a customer and/or service. */
export default function WeightRules() {
  const rules = useApi<Rule[]>('/weight-rules');
  const customers = useApi<{ items: { id: string; code: string; name: string }[] }>('/customers?pageSize=200');
  const services = useApi<{ id: string; code: string; name: string; volumetricDivisor: number }[]>('/services');
  const act = useAction();
  const [f, setF] = useState<F>(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const edit = can(editId ? 'contracts:update' : 'contracts:create');
  const set = (k: keyof F) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const check = (k: 'halfWeight' | 'lineWise' | 'active', label: string) => (
    <label style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{label}</label>
  );

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      customerId: f.customerId || null, serviceId: f.serviceId || null, docType: f.docType, volumetricDivisor: opt(f.volumetricDivisor), rounding: opt(f.rounding),
      multiplier: Number(f.multiplier || 1), volDiscountPercent: Number(f.volDiscountPercent || 0), halfWeight: f.halfWeight, lineWise: f.lineWise, minWeight: opt(f.minWeight), active: f.active, note: f.note || null,
    };
    const r = await act.run(() => (editId ? api(`/weight-rules/${editId}`, { method: 'PATCH', body }) : api('/weight-rules', { body })));
    if (r) {
      setF(blank);
      setEditId(null);
      await rules.reload();
    }
  }
  function load(r: Rule) {
    setEditId(r.id);
    setF({
      customerId: r.customerId ?? '', serviceId: r.serviceId ?? '', docType: r.docType, volumetricDivisor: r.volumetricDivisor === null ? '' : String(r.volumetricDivisor), rounding: r.rounding ?? '',
      multiplier: String(Number(r.multiplier)), volDiscountPercent: String(Number(r.volDiscountPercent)), halfWeight: r.halfWeight, lineWise: r.lineWise, minWeight: r.minWeight ?? '', active: r.active, note: r.note ?? '',
    });
    window.scrollTo(0, 0);
  }
  const divisorText = (r: Rule) => (r.volumetricDivisor === 0 ? 'No volumetric' : r.volumetricDivisor ? `÷ ${r.volumetricDivisor}` : `service (÷ ${r.service?.volumetricDivisor ?? 5000})`);

  return (
    <Shell title="Weight rules">
      <h1>Weight rules (CFT contracts)</h1>
      <p className="muted" style={{ marginTop: -6 }}>The most specific active rule wins: customer + service, then customer, then service. Without a rule the service&apos;s divisor and rounding apply.</p>
      <ErrorBox error={act.error || rules.error} />
      {can('contracts:create') && (
        <form className="panel" onSubmit={save}>
          <h2>{editId ? 'Edit rule' : 'New rule'}</h2>
          <div className="grid4">
            <label>Customer<select value={f.customerId} onChange={set('customerId')}><option value="">All customers</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
            <label>Service<select value={f.serviceId} onChange={set('serviceId')}><option value="">All services</option>{services.data?.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}</select></label>
            <label>Document type<select value={f.docType} onChange={set('docType')}><option value="ALL">All</option><option value="NDOX">Non-document</option><option value="DOX">Document</option></select></label>
            <label>Volumetric divisor<input type="number" min={0} value={f.volumetricDivisor} onChange={set('volumetricDivisor')} placeholder="service default; 0 = none" /></label>
            <label>Round up to (kg)<input type="number" min={0} step="0.001" value={f.rounding} onChange={set('rounding')} placeholder="service default" /></label>
            <label>Volumetric multiplier<input type="number" min={0.01} step="0.01" value={f.multiplier} onChange={set('multiplier')} /></label>
            <label>Volume weight discount %<input type="number" min={0} max={100} step="0.01" value={f.volDiscountPercent} onChange={set('volDiscountPercent')} /></label>
            <label>Minimum (ADD) weight kg<input type="number" min={0} step="0.001" value={f.minWeight} onChange={set('minWeight')} placeholder="none" /></label>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            {check('halfWeight', 'Half weight (actual + half the extra volumetric)')}
            {check('lineWise', 'Line-wise (round each box, then add)')}
            {check('active', 'Active')}
            <label style={{ flex: 1 }}>Note<input value={f.note} maxLength={200} onChange={set('note')} /></label>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <div className="spacer" />
            {editId && <button type="button" onClick={() => { setEditId(null); setF(blank); }}>Cancel</button>}
            <button className="primary" disabled={act.busy || !edit}>{editId ? 'Save rule' : 'Add rule'}</button>
          </div>
        </form>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>Customer</th><th>Service</th><th>Doc</th><th>Volumetric</th><th>Rounding</th><th>Multiplier</th><th>Vol. discount</th><th>Half wt</th><th>Line-wise</th><th>Min wt</th><th>Status</th><th /></tr></thead>
          <tbody>
            {(rules.data ?? []).map((r) => (
              <tr key={r.id} className={r.active ? '' : 'muted'}>
                <td>{r.customer ? `${r.customer.code} · ${r.customer.name}` : 'All'}</td>
                <td>{r.service ? r.service.code : 'All'}</td>
                <td>{r.docType}</td>
                <td>{divisorText(r)}</td>
                <td>{r.rounding ? `${Number(r.rounding)} kg` : 'service'}</td>
                <td>× {Number(r.multiplier)}</td>
                <td>{Number(r.volDiscountPercent) ? `${Number(r.volDiscountPercent)}%` : '–'}</td>
                <td>{r.halfWeight ? 'Yes' : '–'}</td>
                <td>{r.lineWise ? 'Yes' : '–'}</td>
                <td>{r.minWeight ? `${Number(r.minWeight)} kg` : '–'}</td>
                <td>{r.active ? 'Active' : 'Off'}</td>
                <td>{can('contracts:update') && <button className="link" onClick={() => load(r)}>Edit</button>}</td>
              </tr>
            ))}
            {!rules.data?.length && !rules.loading && <tr><td colSpan={12} className="muted">No weight rules yet: every service uses its own divisor and rounding.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
