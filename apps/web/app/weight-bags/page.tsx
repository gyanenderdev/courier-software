'use client';

import Link from 'next/link';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';
import { istToday, qs } from '@/lib/reports';

const minus30 = () => new Date(Date.now() - 30 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
const kg = (v: unknown) => (v === null || v === undefined ? '' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3 }));

/** ITD Manifest > Weight Bags: bags weighed again (airport / mobile app) vs the manifest weight. */
export default function WeightBags() {
  const [f, setF] = useState({ from: minus30(), to: istToday(), q: '' });
  const [applied, setApplied] = useState(f);
  const list = useApi<any[]>(`/weight-bags?${qs(applied)}`);
  const [openId, setOpenId] = useState('');
  const m = useApi<any>(openId ? `/weight-bags/${openId}` : null);
  const [w, setW] = useState<Record<string, string>>({});
  const act = useAction();
  const open = (id: string) => { setOpenId(id); setW({}); };
  const val = (b: any) => w[b.id] ?? (b.scaleWeight === null ? '' : String(Number(b.scaleWeight)));
  const save = async () => {
    const bags = m.data.bags.filter((b: any) => w[b.id] !== undefined).map((b: any) => ({ id: b.id, scaleWeight: w[b.id] === '' ? null : Number(w[b.id]) }));
    if (!bags.length) return;
    const r = await act.run(() => api(`/weight-bags/${openId}`, { method: 'PATCH', body: { bags } }));
    if (r) { m.setData(r); setW({}); void list.reload(); }
  };

  return (
    <Shell title="Weight bags">
      <h1>Weight bags</h1>
      <form className="panel row compact" onSubmit={(e) => { e.preventDefault(); setApplied(f); }}>
        <label>From<input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label>To<input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        <label>Manifest / run / master no.<input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></label>
        <button className="primary">Show</button>
      </form>
      <ErrorBox error={list.error || m.error || act.error} />
      <div className="fr" style={{ gridTemplateColumns: openId ? '1fr 480px' : '1fr' }}>
        <div className="panel" style={{ minWidth: 0 }}>
          <div className="table-scroll">
            <table className="dense">
              <thead><tr><th>Manifest no.</th><th>Run no.</th><th>Master no.</th><th>Hub</th><th>Vendor</th><th className="r">Bags</th><th className="r">Weighed</th><th className="r">AWB wt</th><th className="r">Manifest wt</th><th className="r">Mobile app wt</th><th className="r">Difference</th><th>Status</th><th>Created</th></tr></thead>
              <tbody>
                {list.data?.map((x) => (
                  <tr key={x.id} className={openId === x.id ? 'sel' : ''} onClick={() => open(x.id)} style={{ cursor: 'pointer' }}>
                    <td><b>{x.manifestNo}</b></td><td>{x.runNo ?? ''}</td><td>{x.mawbNo ?? ''}</td><td>{x.hub}</td><td>{x.vendor}</td><td className="r">{x.totalBags}</td><td className="r">{x.weighedBags}</td>
                    <td className="r">{kg(x.awbWeight)}</td><td className="r">{kg(x.manifestWeight)}</td><td className="r">{kg(x.scaleWeight)}</td>
                    <td className={`r ${x.difference > 0 ? 'neg' : ''}`}>{x.difference === null ? '' : `${x.difference > 0 ? '+' : ''}${kg(x.difference)}`}</td>
                    <td><Badge value={x.status} /></td><td>{fmt.date(x.createdAt)}</td>
                  </tr>
                ))}
                {list.data && !list.data.length && <tr><td colSpan={13} className="muted">No manifests in these dates.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        {openId && m.data && (
          <div className="panel">
            <div className="row"><h2 style={{ margin: 0 }}>{m.data.manifestNo}</h2><Link href={`/manifests/${m.data.id}`}>Open manifest</Link><div className="spacer" /><button className="link" onClick={() => setOpenId('')}>Close</button></div>
            <table className="dense" style={{ marginTop: 8 }}>
              <thead><tr><th>Bag</th><th>Dest.</th><th className="r">AWBs</th><th className="r">PCS</th><th className="r">AWB wt</th><th className="r">Bag wt</th><th className="r">Weighed (kg)</th><th className="r">Diff</th></tr></thead>
              <tbody>
                {m.data.bags.map((b: any) => {
                  const v = val(b);
                  const diff = v === '' || b.weight === null ? null : Number(v) - Number(b.weight);
                  return (
                    <tr key={b.id}>
                      <td>{b.bagNo}</td><td>{b.destination ?? ''}</td><td className="r">{b.awbs}</td><td className="r">{b.pieces}</td><td className="r">{kg(b.awbWeight)}</td><td className="r">{kg(b.weight)}</td>
                      <td className="r"><input type="number" step="0.001" min={0} value={v} disabled={!can('manifest:update')} onChange={(e) => setW({ ...w, [b.id]: e.target.value })} style={{ width: 90, textAlign: 'right' }} /></td>
                      <td className={`r ${diff !== null && diff > 0 ? 'neg' : ''}`}>{diff === null ? '' : `${diff > 0 ? '+' : ''}${kg(Math.round(diff * 1000) / 1000)}`}</td>
                    </tr>
                  );
                })}
                {!m.data.bags.length && <tr><td colSpan={8} className="muted">No bags on this manifest.</td></tr>}
              </tbody>
            </table>
            {can('manifest:update') && <button className="primary" style={{ marginTop: 10 }} disabled={act.busy || !Object.keys(w).length} onClick={save}>Save weights</button>}
          </div>
        )}
      </div>
    </Shell>
  );
}
