'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';
import { shortForm } from '@/lib/customs';

export default function CustomsBatch() {
  const { id } = useParams<{ id: string }>();
  const { data: b, error, reload, setData } = useApi<any>(`/customs/batches/${id}`);
  const [filing, setFiling] = useState(false);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [common, setCommon] = useState('');
  const act = useAction();
  if (!b) return <Shell title="Batch"><ErrorBox error={error} /></Shell>;
  const edit = can('customs:update');
  const counts = b.entries.reduce((m: Record<string, number>, e: any) => ({ ...m, [e.status]: (m[e.status] ?? 0) + 1 }), {});
  const total = b.entries.reduce((t: number, e: any) => t + Number(e.valueInr), 0);

  async function markFiled() {
    const body = { filedRef: common || undefined, refs: Object.entries(refs).filter(([, v]) => v.trim()).map(([awbNo, filedRef]) => ({ awbNo, filedRef: filedRef.trim() })) };
    const r = await act.run(() => api(`/customs/batches/${b.id}/filed`, { body }));
    if (r) { setData(r); setFiling(false); }
  }
  const outcome = (entryId: string, status: 'CLEARED' | 'HELD') => {
    const reason = status === 'HELD' ? window.prompt('What did customs ask for?') : undefined;
    if (status === 'HELD' && !reason) return;
    void act.run(async () => { await api(`/customs/entries/${entryId}/status`, { body: { status, reason } }); await reload(); });
  };

  return (
    <Shell title={b.batchNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Batch {b.batchNo}</h1>
        <Badge value={b.status} />
        <div className="spacer" />
        {can('customs:export') && <button onClick={() => act.run(() => openFile(`/customs/batches/${b.id}/eccs.csv`, `${b.batchNo}-eccs.csv`))}>Download ECCS file</button>}
        <button onClick={() => act.run(() => openFile(`/customs/batches/${b.id}/print`))}>Print all {b.direction === 'EXPORT' ? 'CSBs' : 'CBEs'}</button>
        {edit && b.status === 'READY' && <button className="primary" onClick={() => setFiling(!filing)}>Mark filed on ECCS</button>}
      </div>
      <ErrorBox error={act.error} />
      <div className="grid4" style={{ marginBottom: 16 }}>
        <div className="panel kpi"><span className="muted">{b.direction === 'EXPORT' ? 'Export · CSB' : 'Import · CBE'}</span><b style={{ fontSize: 16 }}>{b.port || 'Port not set'}</b></div>
        <div className="panel kpi"><span className="muted">MAWB / flight</span><b style={{ fontSize: 16 }}>{b.mawbNo || '–'} · {b.flightNo || '–'} {fmt.date(b.flightDate)}</b></div>
        <div className="panel kpi"><span className="muted">AWBs · value</span><b style={{ fontSize: 16 }}>{b.entries.length} · ₹ {fmt.money(total)}</b></div>
        <div className="panel kpi"><span className="muted">Customs result</span><b style={{ fontSize: 16 }}>{counts.CLEARED ?? 0} cleared · <span className={counts.HELD ? 'neg' : ''}>{counts.HELD ?? 0} held</span></b></div>
      </div>
      {filing && (
        <div className="panel" style={{ background: '#f6fafc' }}>
          <h3 className="sec-title">Filed on ECCS</h3>
          <p className="muted" style={{ marginTop: 0 }}>Enter the CSB / CBE numbers ECCS gave. Leave an AWB blank to use the common number. After this the details are locked.</p>
          <label style={{ maxWidth: 280 }}>Common number (optional)<input value={common} onChange={(e) => setCommon(e.target.value)} /></label>
          <div className="row" style={{ marginTop: 10 }}><div className="spacer" /><button onClick={() => setFiling(false)}>Close</button><button className="primary" disabled={act.busy} onClick={markFiled}>Save as filed</button></div>
        </div>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>AWB</th><th>Form</th><th>Customer</th><th>Consignee</th><th className="r">Pcs</th><th className="r">Wt</th><th className="r">Value ₹</th><th>{filing ? 'ECCS number' : 'ECCS ref'}</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {b.entries.map((e: any) => (
              <tr key={e.id}>
                <td><Link href={`/customs/${e.shipment.awbNo}`}>{e.shipment.awbNo}</Link></td>
                <td>{shortForm(e.form)}</td>
                <td>{e.shipment.customer.code}</td>
                <td>{e.shipment.consignee?.company || e.shipment.consignee?.name}<div className="muted" style={{ fontSize: 12 }}>{e.shipment.destCity} {e.shipment.destCountry}</div></td>
                <td className="r">{e.shipment.pieces}</td>
                <td className="r">{Number(e.shipment.actualWeight)}</td>
                <td className="r">{fmt.money(e.valueInr)}</td>
                <td>{filing ? <input value={refs[e.shipment.awbNo] ?? ''} onChange={(x) => setRefs({ ...refs, [e.shipment.awbNo]: x.target.value })} style={{ width: 130 }} /> : e.filedRef}</td>
                <td><Badge value={e.status} />{e.holdReason && <div className="muted" style={{ fontSize: 12 }}>{e.holdReason}</div>}</td>
                <td><div className="row" style={{ gap: 10 }}>
                  {edit && b.status === 'READY' && <button className="link" onClick={() => act.run(async () => setData(await api(`/customs/batches/${b.id}/entries/${e.id}`, { method: 'DELETE' })))}>Remove</button>}
                  {edit && ['FILED', 'HELD'].includes(e.status) && <button className="link" onClick={() => outcome(e.id, 'CLEARED')}>Cleared</button>}
                  {edit && e.status === 'FILED' && <button className="link" onClick={() => outcome(e.id, 'HELD')}>Hold</button>}
                </div></td>
              </tr>
            ))}
            {!b.entries.length && <tr><td colSpan={10} className="muted">No AWBs left in this batch.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
