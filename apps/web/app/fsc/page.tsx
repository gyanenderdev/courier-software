'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';
import { qs } from '@/lib/reports';

const blank = { id: '', side: 'SALES', customerId: '', serviceId: '', vendorId: '', percent: '', effectiveFrom: '', effectiveTo: '', active: true };

/** ITD FSC master: fuel surcharge % by sales / purchase, customer, service and vendor, with dates. */
export default function FscMaster() {
  const vendorView = can('awb.vendor:view');
  const [flt, setFlt] = useState({ side: '', customerId: '', serviceId: '', vendorId: '', active: '', on: '' });
  const list = useApi<any[]>(`/rates/fsc?${qs(flt)}`);
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const services = useApi<any[]>('/services');
  const vendors = useApi<any[]>(vendorView ? '/vendors' : null);
  const [f, setF] = useState(blank);
  const act = useAction();
  const edit = can('contracts:update');

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      side: f.side, customerId: f.side === 'SALES' ? f.customerId || null : null, serviceId: f.serviceId || null, vendorId: f.vendorId || null,
      percent: Number(f.percent), effectiveFrom: f.effectiveFrom, effectiveTo: f.effectiveTo || null, active: f.active,
    };
    const ok = await act.run(() => (f.id ? api(`/rates/fsc/${f.id}`, { method: 'PATCH', body }) : api('/rates/fsc', { body })));
    if (ok) {
      setF(blank);
      await list.reload();
    }
  }

  const opt = (rows: any[] | null | undefined, label: (x: any) => string) => rows?.map((x) => <option key={x.id} value={x.id}>{label(x)}</option>);
  const custOpts = opt(customers.data?.items, (c) => `${c.code} · ${c.name}`);
  const svcOpts = opt(services.data, (s) => s.code);
  const vendOpts = opt(vendors.data, (v) => v.code);

  return (
    <Shell title="FSC">
      <h1>FSC (fuel surcharge)</h1>
      <p className="muted" style={{ marginTop: -6 }}>The most specific rule in force on the booking date is used: customer, then service, then vendor. A customer&apos;s own rate contract FSC still wins.</p>
      {can('contracts:create') && (
        <form className="panel" onSubmit={save}>
          <h2>{f.id ? 'Edit FSC' : 'New FSC'}</h2>
          <div className="grid6">
            <label>Billing type<select value={f.side} onChange={(e) => setF({ ...f, side: e.target.value, customerId: e.target.value === 'SALES' ? f.customerId : '' })}><option value="SALES">Sales</option>{vendorView && <option value="PURCHASE">Purchase</option>}</select></label>
            <label>Customer<select value={f.customerId} disabled={f.side !== 'SALES'} onChange={(e) => setF({ ...f, customerId: e.target.value })}><option value="">All customers</option>{custOpts}</select></label>
            <label>Service<select value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.target.value })}><option value="">All services</option>{svcOpts}</select></label>
            {vendorView && <label>Vendor<select value={f.vendorId} onChange={(e) => setF({ ...f, vendorId: e.target.value })}><option value="">All vendors</option>{vendOpts}</select></label>}
            <label>Percentage<input type="number" min="0" max="100" step="0.01" value={f.percent} onChange={(e) => setF({ ...f, percent: e.target.value })} required /></label>
            <label>Effective from<input type="date" value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} required /></label>
            <label>Effective to<input type="date" value={f.effectiveTo} onChange={(e) => setF({ ...f, effectiveTo: e.target.value })} /></label>
            <label>Status<select value={f.active ? '1' : '0'} onChange={(e) => setF({ ...f, active: e.target.value === '1' })}><option value="1">Active</option><option value="0">Inactive</option></select></label>
            <label className="btn-cell"><span className="row" style={{ gap: 6 }}>{f.id && <button type="button" onClick={() => setF(blank)}>Cancel</button>}<button className="primary" disabled={act.busy}>{f.id ? 'Update' : 'Save'}</button></span></label>
          </div>
        </form>
      )}
      <ErrorBox error={act.error || list.error} />
      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          {vendorView && <label>Billing type<select value={flt.side} onChange={(e) => setFlt({ ...flt, side: e.target.value })}><option value="">All</option><option value="SALES">Sales</option><option value="PURCHASE">Purchase</option></select></label>}
          <label>Customer<select value={flt.customerId} onChange={(e) => setFlt({ ...flt, customerId: e.target.value })}><option value="">All</option>{custOpts}</select></label>
          <label>Service<select value={flt.serviceId} onChange={(e) => setFlt({ ...flt, serviceId: e.target.value })}><option value="">All</option>{svcOpts}</select></label>
          {vendorView && <label>Vendor<select value={flt.vendorId} onChange={(e) => setFlt({ ...flt, vendorId: e.target.value })}><option value="">All</option>{vendOpts}</select></label>}
          <label>In force on<input type="date" value={flt.on} onChange={(e) => setFlt({ ...flt, on: e.target.value })} /></label>
          <label>Status<select value={flt.active} onChange={(e) => setFlt({ ...flt, active: e.target.value })}><option value="">All</option><option value="true">Active</option><option value="false">Inactive</option></select></label>
        </div>
        <table className="dense">
          <thead><tr><th>Billing type</th><th>Customer</th><th>Service</th>{vendorView && <th>Vendor</th>}<th>Effective from</th><th>Effective to</th><th className="r">FSC %</th><th>Status</th>{edit && <th></th>}</tr></thead>
          <tbody>
            {list.data?.map((r) => (
              <tr key={r.id}>
                <td>{r.side === 'SALES' ? 'Sales' : 'Purchase'}</td>
                <td>{r.customer ? `${r.customer.code} · ${r.customer.name}` : <span className="muted">All</span>}</td>
                <td>{r.service?.code ?? <span className="muted">All</span>}</td>
                {vendorView && <td>{r.vendor?.code ?? <span className="muted">All</span>}</td>}
                <td>{fmt.date(r.effectiveFrom)}</td><td>{r.effectiveTo ? fmt.date(r.effectiveTo) : '–'}</td>
                <td className="r">{Number(r.percent)}</td><td>{r.active ? 'Active' : 'Inactive'}</td>
                {edit && (
                  <td>
                    <button className="link" onClick={() => { setF({ id: r.id, side: r.side, customerId: r.customerId ?? '', serviceId: r.serviceId ?? '', vendorId: r.vendorId ?? '', percent: String(Number(r.percent)), effectiveFrom: r.effectiveFrom.slice(0, 10), effectiveTo: r.effectiveTo?.slice(0, 10) ?? '', active: r.active }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</button>
                    {can('contracts:delete') && <button className="link" style={{ marginLeft: 10 }} disabled={act.busy} onClick={() => { if (window.confirm('Delete this FSC rule?')) void act.run(async () => { await api(`/rates/fsc/${r.id}`, { method: 'DELETE' }); await list.reload(); }); }}>Delete</button>}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {list.data && !list.data.length && <p className="muted">No FSC rules yet.</p>}
      </div>
    </Shell>
  );
}
