'use client';

import { useParams, useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import FieldShell, { useField } from '@/components/FieldShell';
import Scanner, { canScan } from '@/components/Scanner';
import { addressLine, mapsUrl, PICKUP_FAIL_REASONS, queue, telUrl } from '@/lib/field';

export default function FieldPickup() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const f = useField();
  const p = f.work?.sheets.flatMap((s: any) => s.pickups).find((x: any) => x.id === id);
  const [mode, setMode] = useState<'picked' | 'failed' | null>(null);
  const [pieces, setPieces] = useState('');
  const [weight, setWeight] = useState('');
  const [awb, setAwb] = useState('');
  const [awbs, setAwbs] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [scan, setScan] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const addAwb = useCallback((v: string) => {
    const a = v.trim().toUpperCase();
    if (a) setAwbs((list) => (list.includes(a) ? list : [...list, a]));
  }, []);

  if (!p) return <FieldShell title="Pickup" back="/field"><p className="f-empty">{f.work ? 'This pickup is no longer assigned to you.' : 'Loading…'}</p></FieldShell>;
  const open = p.status === 'ASSIGNED' && !p.queued;

  async function save() {
    setErr(null);
    const body = mode === 'picked'
      ? { status: 'PICKED', awbNos: awbs, pieces: pieces ? Number(pieces) : undefined, weight: weight ? Number(weight) : undefined }
      : { status: 'FAILED', reason: reason.trim() };
    if (mode === 'failed' && body.reason!.length < 3) return setErr('Pick or type a reason');
    try {
      queue.add({ kind: 'pickup', ref: p.id, path: `/pickups/${p.id}/result`, body, label: `${p.pickupNo} ${mode === 'picked' ? 'picked' : 'not picked'}` });
    } catch (e) {
      return setErr((e as Error).message);
    }
    const r = await f.afterSave();
    setMsg(r.offline ? 'Saved on phone. It will be sent when the network is back.' : 'Done.');
    setTimeout(() => router.push('/field'), 900);
  }

  return (
    <FieldShell title={p.pickupNo} back="/field">
      <div className="f-card static">
        <div className="f-row"><b>{p.customer.name}</b>{p.priority && <span className="f-pill FAILED">Urgent</span>}</div>
        <div>{p.contactName}</div>
        <div className="f-muted">{addressLine(p.address)}</div>
        <div className="f-small" style={{ marginTop: 6 }}>{new Date(p.pickupDate).toLocaleDateString('en-IN')}{p.timeSlot ? ` · ${p.timeSlot}` : ''} · {p.pieces} pcs{p.weight ? ` · ${Number(p.weight)} kg` : ''}</div>
        {p.remarks && <div className="f-note">{p.remarks}</div>}
        <div className="f-actions">
          <a className="f-btn" href={telUrl(p.phone)}>📞 Call</a>
          <a className="f-btn" href={mapsUrl(p.address)} target="_blank" rel="noreferrer">📍 Map</a>
        </div>
      </div>

      {!open && (
        <div className={`f-result ${p.status}`}>
          {p.status === 'PICKED' ? 'Picked up' : p.status === 'FAILED' ? `Not picked: ${p.statusReason ?? ''}` : p.status}
          {p.queued && <div className="f-small">Saved on phone{p.queueError ? `, but the office refused it: ${p.queueError}` : ', sending when online'}</div>}
        </div>
      )}
      {msg && <div className="f-result PICKED">{msg}</div>}

      {open && !msg && !mode && (
        <div className="f-big-actions">
          <button className="f-btn ok big" onClick={() => { setMode('picked'); setPieces(String(p.pieces)); }}>Picked up</button>
          <button className="f-btn bad big" onClick={() => setMode('failed')}>Could not pick</button>
        </div>
      )}

      {open && !msg && mode === 'picked' && (
        <div className="f-card static">
          <div className="f-grid2">
            <label>Pieces<input inputMode="numeric" value={pieces} onChange={(e) => setPieces(e.target.value.replace(/\D/g, ''))} /></label>
            <label>Weight (kg)<input inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="optional" /></label>
          </div>
          <label style={{ marginTop: 10 }}>AWB numbers collected (optional)</label>
          <div className="f-row" style={{ gap: 6 }}>
            <input value={awb} onChange={(e) => setAwb(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addAwb(awb); setAwb(''); } }} placeholder="Type AWB" style={{ flex: 1 }} />
            <button type="button" className="f-btn" onClick={() => { addAwb(awb); setAwb(''); }}>Add</button>
            {canScan() && <button type="button" className="f-btn" onClick={() => setScan(true)}>Scan</button>}
          </div>
          {scan && <Scanner onCode={addAwb} onClose={() => setScan(false)} />}
          <div className="f-chips">{awbs.map((a) => <button key={a} type="button" className="f-chip" onClick={() => setAwbs(awbs.filter((x) => x !== a))}>{a} ✕</button>)}</div>
          {err && <div className="f-err">{err}</div>}
          <div className="f-actions"><button className="f-btn" onClick={() => setMode(null)}>Back</button><button className="f-btn ok" onClick={save}>Save pickup</button></div>
        </div>
      )}

      {open && !msg && mode === 'failed' && (
        <div className="f-card static">
          <div className="f-chips">{PICKUP_FAIL_REASONS.map((r) => <button key={r} type="button" className={`f-chip ${reason === r ? 'on' : ''}`} onClick={() => setReason(r)}>{r}</button>)}</div>
          <label style={{ marginTop: 10 }}>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Or type the reason" /></label>
          {err && <div className="f-err">{err}</div>}
          <div className="f-actions"><button className="f-btn" onClick={() => setMode(null)}>Back</button><button className="f-btn bad" onClick={save}>Save</button></div>
        </div>
      )}
    </FieldShell>
  );
}
