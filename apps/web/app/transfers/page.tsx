'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function Transfers() {
  const router = useRouter();
  const noFilter = { q: '', awbNo: '', status: '', fromHubId: '', toHubId: '', from: '', to: '' };
  const [flt, setFlt] = useState(noFilter);
  const [applied, setApplied] = useState(noFilter);
  const list = useApi<any[]>(`/transfers?${new URLSearchParams(Object.entries(applied).filter(([, v]) => v))}`);
  const incoming = useApi<any[]>('/transfers?incoming=true');
  const [showAwbs, setShowAwbs] = useState(false);
  const awbs = useApi<any[]>(showAwbs ? '/transfers/incoming-awbs' : null);
  const [scan, setScan] = useState('');
  const [last, setLast] = useState<any>(null);
  const scanAct = useAction();
  const fs = (k: keyof typeof noFilter) => (e: { target: { value: string } }) => setFlt({ ...flt, [k]: e.target.value });

  async function receive(e: FormEvent) {
    e.preventDefault();
    const r = await scanAct.run(() => api('/transfers/receive', { body: { awbNo: scan.trim() } }));
    setScan('');
    if (r) {
      setLast(r);
      await Promise.all([incoming.reload(), showAwbs ? awbs.reload() : null, list.reload()]);
    }
  }
  const hubs = useApi<any[]>('/hubs');
  const [f, setF] = useState({ fromHubId: '', toHubId: '', vehicleNo: '', driverName: '' });
  const act = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
    const r = await act.run(() => api('/transfers', { body }));
    if (r) router.push(`/transfers/${r.id}`);
  }

  const Table = ({ rows }: { rows: any[] | null }) => (
    <table className="dense">
      <thead><tr><th>Transfer</th><th>Created</th><th>From</th><th>To</th><th>Vehicle</th><th className="r">AWBs</th><th className="r">PCS</th><th className="r">Weight</th><th className="r">AWBs left</th><th className="r">PCS remaining</th><th>Dispatched</th><th>Received</th><th>Status</th></tr></thead>
      <tbody>{rows?.map((t) => <tr key={t.id}><td><Link href={`/transfers/${t.id}`}>{t.transferNo}</Link></td><td>{fmt.date(t.createdAt)}</td><td>{t.fromHub.code}</td><td>{t.toHub.code}</td><td>{t.vehicleNo}</td><td className="r">{t.awbCount}</td><td className="r">{t.pieces}</td><td className="r">{t.weight}</td><td className="r">{t.status === 'OPEN' ? '' : t.awbRemaining}</td><td className={`r${t.status === 'RECEIVED' && t.pcsRemaining ? ' neg' : ''}`}>{t.status === 'OPEN' ? '' : t.pcsRemaining}</td><td>{fmt.dateTime(t.dispatchedAt)}</td><td>{fmt.dateTime(t.receivedAt)}</td><td><Badge value={t.status} /></td></tr>)}</tbody>
    </table>
  );

  return (
    <Shell title="Hub transfers">
      <h1>Hub-to-hub transfers</h1>
      <ErrorBox error={act.error || list.error} />
      {can('transfer:create') && (
        <form className="panel row" onSubmit={create}>
          <label>From hub<select value={f.fromHubId} onChange={(e) => setF({ ...f, fromHubId: e.target.value })} required><option value="">Select…</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
          <label>To hub<select value={f.toHubId} onChange={(e) => setF({ ...f, toHubId: e.target.value })} required><option value="">Select…</option>{hubs.data?.filter((h) => h.id !== f.fromHubId).map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
          <label>Vehicle<input value={f.vehicleNo} onChange={(e) => setF({ ...f, vehicleNo: e.target.value.toUpperCase() })} style={{ width: 130 }} /></label>
          <label>Driver<input value={f.driverName} onChange={(e) => setF({ ...f, driverName: e.target.value })} /></label>
          <button className="primary" disabled={act.busy}>New transfer</button>
        </form>
      )}
      {!!incoming.data?.length && (
        <div className="panel">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Incoming to my hub ({incoming.data.length})</h2>
            <div className="spacer" />
            {can('transfer:update') && (
              <form className="row" onSubmit={receive}>
                <label>Receive scan (AWB / forwarding / reference)<input value={scan} onChange={(e) => setScan(e.target.value)} required style={{ width: 220 }} /></label>
                <button className="primary" disabled={scanAct.busy}>Receive</button>
              </form>
            )}
            <button type="button" onClick={() => setShowAwbs(!showAwbs)}>{showAwbs ? 'Hide incoming AWBs' : 'Get all incoming AWBs'}</button>
          </div>
          <ErrorBox error={scanAct.error} />
          {last && <p className="ok-msg" style={{ margin: '0 0 8px' }}>Received {last.awbNo} on {last.transferNo}{last.remaining ? ` · ${last.remaining} AWB(s) left` : ' · transfer complete'}</p>}
          <Table rows={incoming.data} />
          {showAwbs && (
            <table className="dense" style={{ marginTop: 10 }}>
              <thead><tr><th>AWB</th><th>Forwarding</th><th>Customer</th><th>Dest.</th><th className="r">PCS</th><th className="r">Wt</th><th>Transfer</th><th>From</th><th>Dispatched</th></tr></thead>
              <tbody>{awbs.data?.map((a) => <tr key={a.id}><td><Link href={`/shipments/${a.awbNo}`}>{a.awbNo}</Link></td><td>{a.forwardingNo}</td><td>{a.customer.code}</td><td>{a.destCity} {a.destCountry}</td><td className="r">{a.pieces}</td><td className="r">{Number(a.actualWeight)}</td><td><Link href={`/transfers/${a.transfer.id}`}>{a.transfer.transferNo}</Link></td><td>{a.transfer.fromHub.code}</td><td>{fmt.dateTime(a.transfer.dispatchedAt)}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      )}
      <div className="panel">
        <h2>All transfers</h2>
        <form className="row" style={{ marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); setApplied(flt); }}>
          <label>Search<input placeholder="Transfer / vehicle / driver" value={flt.q} onChange={fs('q')} /></label>
          <label>AWB / parcel<input value={flt.awbNo} onChange={fs('awbNo')} style={{ width: 130 }} /></label>
          <label>From hub<select value={flt.fromHubId} onChange={fs('fromHubId')}><option value="">All</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
          <label>To hub<select value={flt.toHubId} onChange={fs('toHubId')}><option value="">All</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
          <label>Status<select value={flt.status} onChange={fs('status')}>{['', 'OPEN', 'DISPATCHED', 'RECEIVED'].map((x) => <option key={x} value={x}>{x || 'All'}</option>)}</select></label>
          <label>From<input type="date" value={flt.from} onChange={fs('from')} /></label>
          <label>To<input type="date" value={flt.to} onChange={fs('to')} /></label>
          <button className="primary">Filter</button>
          <button type="button" onClick={() => { setFlt(noFilter); setApplied(noFilter); }}>Reset</button>
        </form>
        <Table rows={list.data} />
      </div>
    </Shell>
  );
}
