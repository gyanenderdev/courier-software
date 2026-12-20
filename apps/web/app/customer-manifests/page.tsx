'use client';

import { FormEvent, useState } from 'react';
import ManifestDetail from '@/components/ManifestDetail';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';
import { qs } from '@/lib/reports';

/** ITD Manifest > Customer Incoming Transfer Manifest: list with filters, receive by scan, and make one for a customer. */
export default function CustomerManifests() {
  const [flt, setFlt] = useState({ manifestNo: '', customerId: '', hubId: '', awbNo: '', status: '', from: '', to: '' });
  const list = useApi<any[]>(`/customer-manifests?${qs(flt)}`);
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500&active=true');
  const hubs = useApi<any[]>('/hubs');
  const [open, setOpen] = useState<any | null>(null);
  const [make, setMake] = useState(false);
  const [nf, setNf] = useState({ customerId: '', hubId: '', bags: '0', vehicleNo: '', remarks: '' });
  const [pick, setPick] = useState<string[]>([]);
  const avail = useApi<any[]>(make && nf.customerId ? `/customer-manifests/available/${nf.customerId}` : null);
  const act = useAction();
  const set = (k: string, v: string) => setFlt({ ...flt, [k]: v });

  async function view(id: string) {
    const r = await act.run(() => api(`/customer-manifests/${id}`));
    if (r) setOpen(r);
  }
  async function create(e: FormEvent) {
    e.preventDefault();
    const r: any = await act.run(() => api('/customer-manifests', { body: { ...nf, bags: Number(nf.bags || 0), hubId: nf.hubId || null, awbNos: pick } }));
    if (r) { setMake(false); setPick([]); setOpen(r); await list.reload(); }
  }

  return (
    <Shell title="Customer incoming manifests">
      <div className="row" style={{ marginBottom: 10 }}>
        <h1 style={{ margin: 0 }}>Customer incoming manifests</h1>
        <div className="spacer" />
        {can('transfer:export') && <button onClick={() => openFile(`/customer-manifests/export.csv?${qs(flt)}`, 'customer-incoming-manifests.csv')}>Export</button>}
        {can('transfer:create') && <button className="primary" onClick={() => { setMake(!make); setOpen(null); }}>New manifest for a customer</button>}
      </div>
      <div className="panel compact filters">
        <label>Manifest no.<input value={flt.manifestNo} onChange={(e) => set('manifestNo', e.target.value)} /></label>
        <label>AWB no.<input value={flt.awbNo} onChange={(e) => set('awbNo', e.target.value)} /></label>
        <label>Customer<select value={flt.customerId} onChange={(e) => set('customerId', e.target.value)}><option value="">All</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <label>Hub<select value={flt.hubId} onChange={(e) => set('hubId', e.target.value)}><option value="">All</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
        <label>Status<select value={flt.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{['SUBMITTED', 'PARTIAL', 'RECEIVED', 'CANCELLED'].map((s) => <option key={s}>{s}</option>)}</select></label>
        <label>From<input type="date" value={flt.from} onChange={(e) => set('from', e.target.value)} /></label>
        <label>To<input type="date" value={flt.to} onChange={(e) => set('to', e.target.value)} /></label>
      </div>
      <ErrorBox error={act.error || list.error} />
      {make && (
        <form className="panel compact sf" onSubmit={create}>
          <fieldset>
            <legend>New manifest</legend>
            <div className="form-grid">
              <label>Customer<select value={nf.customerId} onChange={(e) => { setNf({ ...nf, customerId: e.target.value }); setPick([]); }} required><option value="">Select…</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
              <label>Receiving hub<select value={nf.hubId} onChange={(e) => setNf({ ...nf, hubId: e.target.value })}><option value="">Customer's pickup hub</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code} · {h.name}</option>)}</select></label>
              <label>Bags<input type="number" min="0" value={nf.bags} onChange={(e) => setNf({ ...nf, bags: e.target.value })} /></label>
              <label>Vehicle no.<input value={nf.vehicleNo} onChange={(e) => setNf({ ...nf, vehicleNo: e.target.value.toUpperCase() })} /></label>
              <label className="sf-wide">Remarks<input value={nf.remarks} onChange={(e) => setNf({ ...nf, remarks: e.target.value })} /></label>
            </div>
          </fieldset>
          {avail.data && (
            <table className="dense">
              <thead><tr><th><input type="checkbox" checked={pick.length > 0 && pick.length === avail.data.length} onChange={(e) => setPick(e.target.checked ? avail.data!.map((s) => s.awbNo) : [])} /></th><th>AWB</th><th>Booked</th><th>Reference</th><th>Consignee</th><th>Dest.</th><th className="r">PCS</th><th className="r">Weight</th></tr></thead>
              <tbody>
                {avail.data.length === 0 && <tr><td colSpan={8} className="muted">No open AWBs for this customer.</td></tr>}
                {avail.data.map((s) => (
                  <tr key={s.id} className={pick.includes(s.awbNo) ? 'sel' : ''}>
                    <td><input type="checkbox" checked={pick.includes(s.awbNo)} onChange={(e) => setPick(e.target.checked ? [...pick, s.awbNo] : pick.filter((a) => a !== s.awbNo))} /></td>
                    <td>{s.awbNo}</td><td>{fmt.date(s.bookingDate)}</td><td>{s.referenceNo}</td><td>{s.consignee?.name}</td><td>{s.destCountry}</td><td className="r">{s.pieces}</td><td className="r">{Number(s.actualWeight)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="row" style={{ marginTop: 8 }}><span className="muted">{pick.length} AWBs selected</span><div className="spacer" /><button type="button" onClick={() => setMake(false)}>Close</button><button className="primary" disabled={act.busy || pick.length === 0}>Create manifest</button></div>
        </form>
      )}
      {open && <ManifestDetail key={open.id} m={open} staff onChange={(m) => { setOpen(m); list.reload(); }} onClose={() => setOpen(null)} />}
      <div className="panel compact">
        <table className="dense">
          <thead><tr><th>Manifest no.</th><th>Date</th><th>Customer</th><th>Hub</th><th className="r">AWBs</th><th className="r">Parcels</th><th className="r">Weight</th><th className="r">Received</th><th className="r">Bags</th><th>Status</th><th>Created</th><th></th></tr></thead>
          <tbody>
            {list.data?.length === 0 && <tr><td colSpan={12} className="muted">No manifests found.</td></tr>}
            {list.data?.map((m) => (
              <tr key={m.id} className={open?.id === m.id ? 'sel' : ''}>
                <td>{m.manifestNo}</td><td>{fmt.date(m.manifestDate)}</td><td>{m.customer.code} · {m.customer.name}</td><td>{m.hub?.code}</td>
                <td className="r">{m.awbs}</td><td className="r">{m.parcels}</td><td className="r">{m.weight}</td><td className="r">{m.received}/{m.awbs}</td><td className="r">{m.bags}</td>
                <td><Badge value={m.status} /></td><td>{fmt.dateTime(m.createdAt)}</td>
                <td><button className="link" onClick={() => view(m.id)}>{m.status === 'SUBMITTED' || m.status === 'PARTIAL' ? 'Open / receive' : 'Open'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
