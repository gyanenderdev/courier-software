'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

type Row = { pieces: string; weight: string; forwardingNo: string };

/** ITD "Split AWB": cut one AWB into parts, each bagged and manifested on its own. */
export default function SplitAwb({ s }: { s: any }) {
  const { data, setData } = useApi<any>(`/shipments/${s.id}/parts`);
  const act = useAction();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [fwd, setFwd] = useState<Record<number, string>>({});
  const mayEdit = can('awb:split');
  if (!data) return null;
  const parts: any[] = data.parts;
  if (!parts.length && !mayEdit) return null;
  const bagged = parts.some((p) => p.bagId);
  const closed = ['CANCELLED', 'DELIVERED', 'RTO'].includes(s.status) || !!s.bag;

  function start() {
    const pcs = Number(s.pieces);
    const n = 2;
    const wt = Number(s.actualWeight);
    setRows(
      Array.from({ length: n }, (_, i) => ({
        pieces: String(Math.floor(pcs / n) + (i < pcs % n ? 1 : 0) || 1),
        weight: String(Math.round((wt / n) * 1000) / 1000),
        forwardingNo: '',
      })),
    );
  }
  const set = (i: number, k: keyof Row, v: string) => setRows(rows!.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const sumPcs = rows?.reduce((t, r) => t + (Number(r.pieces) || 0), 0) ?? 0;
  const sumWt = rows?.reduce((t, r) => t + (Number(r.weight) || 0), 0) ?? 0;

  async function save() {
    const r = await act.run(() =>
      api(`/shipments/${s.id}/split`, { body: { parts: rows!.map((x) => ({ pieces: Number(x.pieces), weight: Number(x.weight), forwardingNo: x.forwardingNo || undefined })) } }),
    );
    if (r) { setData(r); setRows(null); }
  }

  return (
    <div className="panel">
      <div className="row">
        <h2 style={{ margin: 0 }}>Split AWB</h2>
        <span className="muted">{parts.length ? `${parts.length} parts, each bagged on its own (scan the part no. at bagging)` : 'cut this AWB into parts that go in different bags / manifests'}</span>
        <div className="spacer" />
        {mayEdit && !rows && !closed && !bagged && <button onClick={() => (parts.length ? setRows(parts.map((p) => ({ pieces: String(p.pieces), weight: String(Number(p.weight)), forwardingNo: p.forwardingNo ?? '' }))) : start())}>{parts.length ? 'Change split' : 'Split AWB'}</button>}
        {mayEdit && !rows && parts.length > 0 && !bagged && (
          <button className="link" disabled={act.busy} onClick={() => act.run(async () => setData(await api(`/shipments/${s.id}/split`, { method: 'DELETE' })))}>Remove split</button>
        )}
      </div>
      <ErrorBox error={act.error} />
      {rows && (
        <div style={{ marginTop: 8 }}>
          <table>
            <thead><tr><th>Part</th><th className="r">Pcs</th><th className="r">Weight (kg)</th><th>Forwarding no.</th><th></th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{s.awbNo}-{i + 1}</td>
                  <td className="r"><input type="number" min={1} value={r.pieces} onChange={(e) => set(i, 'pieces', e.target.value)} style={{ width: 70 }} /></td>
                  <td className="r"><input type="number" min={0.001} step="0.001" value={r.weight} onChange={(e) => set(i, 'weight', e.target.value)} style={{ width: 90 }} /></td>
                  <td><input value={r.forwardingNo} onChange={(e) => set(i, 'forwardingNo', e.target.value)} style={{ width: 150 }} /></td>
                  <td>{rows.length > 2 && <button className="link" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}</td>
                </tr>
              ))}
              <tr>
                <td className="muted">Total</td>
                <td className="r" style={{ color: sumPcs === Number(s.pieces) ? undefined : 'var(--bad)' }}>{sumPcs} / {s.pieces}</td>
                <td className="r muted">{Math.round(sumWt * 1000) / 1000} / {Number(s.actualWeight)}</td>
                <td colSpan={2}></td>
              </tr>
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 8 }}>
            <button onClick={() => setRows([...rows, { pieces: '1', weight: '', forwardingNo: '' }])}>Add part</button>
            <div className="spacer" />
            <button onClick={() => setRows(null)}>Cancel</button>
            <button className="primary" disabled={act.busy || sumPcs !== Number(s.pieces) || rows.some((r) => !(Number(r.weight) > 0))} onClick={save}>Save split</button>
          </div>
        </div>
      )}
      {!rows && parts.length > 0 && (
        <table style={{ marginTop: 8 }}>
          <thead><tr><th>Part no.</th><th className="r">Pcs</th><th className="r">Weight</th><th>Forwarding no.</th><th>Bag</th><th>Manifest</th><th>Run no.</th></tr></thead>
          <tbody>
            {parts.map((p) => (
              <tr key={p.id}>
                <td><b>{p.pcNo}</b></td>
                <td className="r">{p.pieces}</td>
                <td className="r">{Number(p.weight)} kg</td>
                <td>
                  {mayEdit ? (
                    <span className="row" style={{ gap: 4 }}>
                      <input value={fwd[p.partNo] ?? p.forwardingNo ?? ''} onChange={(e) => setFwd({ ...fwd, [p.partNo]: e.target.value })} style={{ width: 140 }} />
                      {fwd[p.partNo] !== undefined && fwd[p.partNo] !== (p.forwardingNo ?? '') && (
                        <button className="link" disabled={act.busy} onClick={() => act.run(async () => { setData(await api(`/shipments/${s.id}/parts/${p.partNo}`, { method: 'PATCH', body: { forwardingNo: fwd[p.partNo] || null } })); setFwd({}); })}>Save</button>
                      )}
                    </span>
                  ) : (p.forwardingNo ?? '–')}
                </td>
                <td>{p.bag ? <Link href={`/bags/${p.bag.bagNo}`}>{p.bag.bagNo}</Link> : <span className="muted">not bagged</span>}</td>
                <td>{p.bag?.manifest ? <>{p.bag.manifest.manifestNo} <Badge value={p.bag.manifest.status} /></> : '–'}</td>
                <td>{p.bag?.manifest?.runNo ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
