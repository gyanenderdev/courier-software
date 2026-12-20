'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';

const STATUS_ORDER = ['HIGHER', 'LOWER', 'NOT_FOUND', 'NO_COST', 'DUPLICATE', 'BAD_VALUE', 'MATCHED'];

/** ITD Vendor Reco > Weight Comparison and Charge Comparison: vendor CSV against our AWBs. */
export default function VendorComparisons() {
  const [kind, setKind] = useState<'WEIGHT' | 'CHARGE'>('WEIGHT');
  const [search, setSearch] = useState('');
  const list = useApi<any[]>(`/vendor-comparisons?kind=${kind}${search ? `&q=${encodeURIComponent(search)}` : ''}`);
  const vendors = useApi<any[]>('/vendors');
  const [openId, setOpenId] = useState('');
  const one = useApi<any>(openId ? `/vendor-comparisons/${openId}` : null);
  const [only, setOnly] = useState('');
  const act = useAction();
  const [f, setF] = useState({ referenceNo: '', vendorId: '', tolerance: '', notes: '' });
  const [file, setFile] = useState<File | null>(null);
  const unit = kind === 'WEIGHT' ? 'kg' : '₹';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    const csv = await file.text();
    const r = await act.run(() => api<any>('/vendor-comparisons', { body: { kind, referenceNo: f.referenceNo, vendorId: f.vendorId || undefined, notes: f.notes || undefined, tolerance: f.tolerance === '' ? undefined : Number(f.tolerance), csv } }));
    if (r) { setF({ referenceNo: '', vendorId: '', tolerance: '', notes: '' }); setFile(null); void list.reload(); setOpenId(r.id); }
  };
  const remove = async (id: string) => { if (confirm('Delete this comparison?') && (await act.run(() => api(`/vendor-comparisons/${id}`, { method: 'DELETE' })))) { setOpenId(''); void list.reload(); } };
  const lines = ((one.data?.lines ?? []) as any[]).filter((l) => !only || l.status === only).sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
  const s = one.data?.summary;

  return (
    <Shell title={kind === 'WEIGHT' ? 'Weight comparison' : 'Charge comparison'}>
      <h1>Vendor weight / charge comparison</h1>
      <div className="tabs-inline">
        {(['WEIGHT', 'CHARGE'] as const).map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setOpenId(''); }}>{k === 'WEIGHT' ? 'Weight comparison' : 'Charge comparison'}</button>)}
      </div>
      <ErrorBox error={list.error || one.error || act.error} />
      {can('purchase:import') && (
        <form className="panel row compact" onSubmit={submit}>
          <label>Reference no.<input value={f.referenceNo} onChange={(e) => setF({ ...f, referenceNo: e.target.value })} required placeholder="Vendor bill / month" /></label>
          <label>Vendor<select value={f.vendorId} onChange={(e) => setF({ ...f, vendorId: e.target.value })}><option value="">–</option>{vendors.data?.map((v) => <option key={v.id} value={v.id}>{v.code}</option>)}</select></label>
          <label>Allowed difference ({unit})<input type="number" step="0.001" min={0} value={f.tolerance} onChange={(e) => setF({ ...f, tolerance: e.target.value })} placeholder={kind === 'WEIGHT' ? '0' : '1'} style={{ width: 110 }} /></label>
          <label>CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required /></label>
          <label style={{ flex: 1, minWidth: 160 }}>Notes<input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
          <button className="primary" disabled={act.busy || !file}>Import {kind === 'WEIGHT' ? 'weight' : 'charge'} comparison</button>
          <span className="muted" style={{ width: '100%', fontSize: 12 }}>CSV needs a column AWB / Forwarding / Tracking no. and a column {kind === 'WEIGHT' ? 'Weight' : 'Amount / Charge / Total'}. Our side: {kind === 'WEIGHT' ? 'chargeable weight' : 'vendor cost (or expected purchase)'}.</span>
        </form>
      )}
      <div className="fr" style={{ gridTemplateColumns: '380px 1fr' }}>
        <div className="panel">
          <input placeholder="Search reference…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: '100%', marginBottom: 6 }} />
          <table className="dense">
            <thead><tr><th>Reference</th><th className="r">Rows</th><th className="r">Off</th><th>Created</th></tr></thead>
            <tbody>
              {list.data?.map((c) => (
                <tr key={c.id} className={openId === c.id ? 'sel' : ''} onClick={() => { setOpenId(c.id); setOnly(''); }} style={{ cursor: 'pointer' }}>
                  <td>{c.referenceNo}</td><td className="r">{c.summary.rows}</td><td className="r">{c.summary.higher + c.summary.lower + c.summary.notFound}</td><td>{fmt.date(c.createdAt)}</td>
                </tr>
              ))}
              {list.data && !list.data.length && <tr><td colSpan={4} className="muted">Nothing imported yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="panel" style={{ minWidth: 0 }}>
          {!one.data && <span className="muted">Pick a comparison on the left.</span>}
          {one.data && s && (
            <>
              <div className="row"><h2 style={{ margin: 0 }}>{one.data.referenceNo}</h2>{one.data.notes && <span className="muted">{one.data.notes}</span>}<div className="spacer" />
                {can('purchase:export') && <button onClick={() => act.run(() => openFile(`/vendor-comparisons/${one.data.id}/export.csv`, `${kind.toLowerCase()}-comparison.csv`))}>Export CSV</button>}
                {can('purchase:delete') && <button className="danger" onClick={() => remove(one.data.id)}>Delete</button>}
              </div>
              <div className="sum-line" style={{ margin: '8px 0' }}>
                {[['', 'All', s.rows], ['MATCHED', 'Matched', s.matched], ['HIGHER', 'Vendor higher', s.higher], ['LOWER', 'Vendor lower', s.lower], ['NOT_FOUND', 'Not found', s.notFound], ['NO_COST', 'No cost', s.noCost], ['DUPLICATE', 'Duplicate', s.duplicate]].map(([k, l, n]) => (
                  <button key={k as string} type="button" className={`link ${only === k ? 'on' : ''}`} onClick={() => setOnly(k as string)} style={{ fontWeight: only === k ? 700 : 400 }}>{l} {n}</button>
                ))}
                <span>Extra billed <b className={s.extra > 0 ? 'neg' : ''}>{s.extra} {unit}</b></span>
              </div>
              <div className="table-scroll" style={{ maxHeight: 520 }}>
                <table className="dense">
                  <thead><tr><th>Ref in file</th><th>AWB</th><th className="r">Ours ({unit})</th><th className="r">Vendor ({unit})</th><th className="r">Difference</th><th>Status</th></tr></thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={i}><td>{l.ref}</td><td>{l.shipmentId ? <Link href={`/shipments/${l.shipmentId}`}>{l.awbNo}</Link> : ''}</td><td className="r">{l.ours ?? ''}</td><td className="r">{l.theirs ?? ''}</td><td className={`r ${l.diff > 0 ? 'neg' : ''}`}>{l.diff === null ? '' : `${l.diff > 0 ? '+' : ''}${l.diff}`}</td><td><Badge value={l.status} /></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </Shell>
  );
}
