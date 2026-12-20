'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';
import { shortForm, TABS } from '@/lib/customs';
import { qs } from '@/lib/reports';

type Tab = (typeof TABS)[number]['key'];

export default function CustomsWorklist() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('pending');
  const [f, setF] = useState({ direction: '', q: '', from: '', to: '' });
  const list = useApi<{ counts: Record<Tab, number>; rows: any[] }>(`/customs/entries?${qs({ tab, ...f })}`);
  const [picked, setPicked] = useState<string[]>([]);
  const [batch, setBatch] = useState({ mawbNo: '', flightNo: '', flightDate: '', port: '' });
  const act = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const rows = list.data?.rows ?? [];
  const pickedRows = rows.filter((r) => picked.includes(r.awbNo));
  const dirs = [...new Set(pickedRows.map((r) => r.direction))];
  const canBatch = tab === 'ready' && can('customs:create');

  async function createBatch() {
    const b = await act.run(() => api('/customs/batches', { body: { direction: dirs[0], awbs: picked, ...Object.fromEntries(Object.entries(batch).filter(([, v]) => v)) } }));
    if (b) router.push(`/customs/batches/${(b as any).id}`);
  }

  return (
    <Shell title="Customs">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Customs · CSB / CBE</h1>
        <div className="spacer" />
        <Link href="/customs/batches" className="button">Filing batches</Link>
      </div>
      <ErrorBox error={act.error || list.error} />
      <div className="grid4" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', marginBottom: 14 }}>
        {TABS.map((t) => (
          <button key={t.key} className={`panel kpi ${tab === t.key ? 'kpi-on' : ''}`} style={{ textAlign: 'left', cursor: 'pointer', borderColor: tab === t.key ? '#18a7a0' : undefined }} onClick={() => { setTab(t.key); setPicked([]); }}>
            <span className="muted">{t.label}</span>
            <b className={t.key === 'held' && list.data?.counts.held ? 'neg' : ''}>{list.data?.counts[t.key] ?? '–'}</b>
          </button>
        ))}
      </div>
      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          <input placeholder="AWB" value={f.q} onChange={set('q')} style={{ width: 160 }} />
          <select value={f.direction} onChange={set('direction')}><option value="">Exports and imports</option><option value="EXPORT">Exports (CSB)</option><option value="IMPORT">Imports (CBE)</option></select>
          <label style={{ flexDirection: 'row', alignItems: 'center' }}>Booked from <input type="date" value={f.from} onChange={set('from')} /></label>
          <label style={{ flexDirection: 'row', alignItems: 'center' }}>to <input type="date" value={f.to} onChange={set('to')} /></label>
        </div>
        {canBatch && picked.length > 0 && (
          <div className="panel" style={{ background: '#f6fafc', margin: '0 0 12px' }}>
            {dirs.length > 1 ? (
              <span className="neg">Pick only exports or only imports for one batch.</span>
            ) : (
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <b>{picked.length} AWB{picked.length > 1 ? 's' : ''} · new {dirs[0] === 'EXPORT' ? 'export' : 'import'} batch</b>
                <label>MAWB no.<input value={batch.mawbNo} onChange={(e) => setBatch({ ...batch, mawbNo: e.target.value })} /></label>
                <label>Flight no.<input value={batch.flightNo} onChange={(e) => setBatch({ ...batch, flightNo: e.target.value })} style={{ width: 110 }} /></label>
                <label>Flight date<input type="date" value={batch.flightDate} onChange={(e) => setBatch({ ...batch, flightDate: e.target.value })} /></label>
                <label>Port code<input value={batch.port} placeholder="from settings" onChange={(e) => setBatch({ ...batch, port: e.target.value })} style={{ width: 120 }} /></label>
                <div className="spacer" />
                <button className="primary" disabled={act.busy} onClick={createBatch}>Create batch</button>
              </div>
            )}
          </div>
        )}
        <table>
          <thead>
            <tr>
              {canBatch && <th><input type="checkbox" checked={rows.length > 0 && picked.length === rows.length} onChange={(e) => setPicked(e.target.checked ? rows.map((r) => r.awbNo) : [])} /></th>}
              <th>AWB</th><th>Booked</th><th>Customer</th><th>Route</th><th>Consignee</th><th>Type</th><th>Form</th><th className="r">Value ₹</th><th>Status</th><th>Batch / ref</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {canBatch && <td><input type="checkbox" checked={picked.includes(r.awbNo)} onChange={(e) => setPicked(e.target.checked ? [...picked, r.awbNo] : picked.filter((a) => a !== r.awbNo))} /></td>}
                <td><Link href={`/customs/${r.awbNo}`}>{r.awbNo}</Link></td>
                <td>{fmt.date(r.bookingDate)}</td>
                <td>{r.customer.code}<div className="muted" style={{ fontSize: 12 }}>{r.customer.name}</div></td>
                <td>{r.originCountry} → {r.destCountry}<div className="muted" style={{ fontSize: 12 }}>{r.direction === 'EXPORT' ? 'Export' : 'Import'}</div></td>
                <td>{r.consigneeName}</td>
                <td>{r.docType}</td>
                <td>{r.customs ? shortForm(r.customs.form) : <span className="muted">not started</span>}</td>
                <td className="r">{r.customs ? fmt.money(r.customs.valueInr) : ''}</td>
                <td>{r.customs ? <Badge value={r.customs.status} /> : <Badge value="NEW" />}{r.customs?.holdReason && <div className="muted" style={{ fontSize: 12 }}>{r.customs.holdReason}</div>}</td>
                <td>{r.customs?.batch && <Link href={`/customs/batches/${r.customs.batch.id}`}>{r.customs.batch.batchNo}</Link>}{r.customs?.filedRef && <div className="muted" style={{ fontSize: 12 }}>{r.customs.filedRef}</div>}</td>
              </tr>
            ))}
            {list.data && !rows.length && <tr><td colSpan={11} className="muted">{tab === 'pending' ? 'Nothing to fill. Every international AWB has its customs details.' : 'No AWBs here.'}</td></tr>}
          </tbody>
        </table>
        {rows.length >= 500 && <p className="muted">Showing the latest 500. Narrow the dates to see older ones.</p>}
      </div>
    </Shell>
  );
}
