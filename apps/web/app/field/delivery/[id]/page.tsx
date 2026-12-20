'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import FieldShell, { useField } from '@/components/FieldShell';
import { addressLine, compressPhoto, DELIVERY_FAIL_REASONS, mapsUrl, queue, RELATIONS, telUrl } from '@/lib/field';

export default function FieldDelivery() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const f = useField();
  const run = f.work?.runs.find((r: any) => r.items.some((i: any) => i.id === id));
  const it = run?.items.find((i: any) => i.id === id);
  const [mode, setMode] = useState<'delivered' | 'failed' | null>(null);
  const [receiver, setReceiver] = useState('');
  const [relation, setRelation] = useState('Self');
  const [reason, setReason] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!it) return <FieldShell title="Delivery" back="/field"><p className="f-empty">{f.work ? 'This AWB is no longer on your delivery sheet.' : 'Loading…'}</p></FieldShell>;
  const s = it.shipment;
  const c = s.consignee ?? {};
  const open = it.result === 'PENDING' && !it.queued;
  const needPod = it.result === 'DELIVERED' && !it.hasPod && f.work.canUploadPod;
  const base = `/drs/${run.id}/items/${it.id}`;

  async function pickPhoto(file?: File) {
    setErr(null);
    if (!file) return;
    try {
      setPhoto(await compressPhoto(file));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function save() {
    setErr(null);
    try {
      if (mode === 'delivered') {
        if (receiver.trim().length < 2) return setErr('Enter who received it');
        queue.add({ kind: 'delivery', ref: it.id, path: `${base}/result`, body: { result: 'DELIVERED', receiverName: receiver.trim(), relation }, label: `${s.awbNo} delivered` });
      } else if (mode === 'failed') {
        if (reason.trim().length < 3) return setErr('Pick or type a reason');
        queue.add({ kind: 'delivery', ref: it.id, path: `${base}/result`, body: { result: 'UNDELIVERED', reason: reason.trim() }, label: `${s.awbNo} not delivered` });
      }
      if (photo && (mode === 'delivered' || needPod)) queue.add({ kind: 'pod', ref: it.id, path: `${base}/pod`, photo, label: `${s.awbNo} POD photo` });
    } catch (e) {
      return setErr((e as Error).message);
    }
    const r = await f.afterSave();
    setMsg(r.offline ? 'Saved on phone. It will be sent when the network is back.' : 'Done.');
    setTimeout(() => router.push('/field'), 900);
  }

  const photoInput = (
    <div className="f-photo">
      {photo ? <img src={photo} alt="POD" /> : <span className="f-muted">Photo of signed copy / parcel with receiver</span>}
      <label className="f-btn">{photo ? 'Retake' : '📷 Take POD photo'}<input type="file" accept="image/*" capture="environment" hidden onChange={(e) => void pickPhoto(e.target.files?.[0])} /></label>
    </div>
  );

  return (
    <FieldShell title={s.awbNo} back="/field">
      <div className="f-card static">
        <div className="f-row"><b>{c.name}</b><span className="f-small">{s.pieces} pcs · {Number(s.actualWeight)} kg</span></div>
        {c.company && <div>{c.company}</div>}
        <div className="f-muted">{addressLine(c)}</div>
        {s.contents && <div className="f-small" style={{ marginTop: 6 }}>Contents: {s.contents}</div>}
        {s.paymentMode === 'TOPAY' && <div className="f-cod-box">To-pay shipment: collect freight before handing over (₹ {Number(s.taxableAmount).toLocaleString('en-IN')} + GST)</div>}
        <div className="f-actions">
          {c.phone && <a className="f-btn" href={telUrl(c.phone)}>📞 Call</a>}
          <a className="f-btn" href={mapsUrl(c)} target="_blank" rel="noreferrer">📍 Map</a>
        </div>
      </div>

      {!open && (
        <div className={`f-result ${it.result}`}>
          {it.result === 'DELIVERED' ? `Delivered to ${it.receiverName ?? ''}` : `Not delivered: ${it.reason ?? ''}`}
          {it.queued && <div className="f-small">Saved on phone{it.queueError ? `, but the office refused it: ${it.queueError}` : ', sending when online'}</div>}
        </div>
      )}
      {msg && <div className="f-result DELIVERED">{msg}</div>}

      {!msg && needPod && !it.queued && (
        <div className="f-card static">
          <b>POD photo missing</b>
          {photoInput}
          {err && <div className="f-err">{err}</div>}
          <div className="f-actions"><button className="f-btn ok" disabled={!photo} onClick={save}>Upload photo</button></div>
        </div>
      )}

      {open && !msg && !mode && (
        <div className="f-big-actions">
          <button className="f-btn ok big" onClick={() => { setMode('delivered'); setReceiver(c.name ?? ''); }}>Delivered</button>
          <button className="f-btn bad big" onClick={() => setMode('failed')}>Not delivered</button>
        </div>
      )}

      {open && !msg && mode === 'delivered' && (
        <div className="f-card static">
          <label>Received by<input value={receiver} onChange={(e) => setReceiver(e.target.value)} /></label>
          <div className="f-chips" style={{ marginTop: 8 }}>{RELATIONS.map((r) => <button key={r} type="button" className={`f-chip ${relation === r ? 'on' : ''}`} onClick={() => setRelation(r)}>{r}</button>)}</div>
          {f.work.canUploadPod && photoInput}
          {err && <div className="f-err">{err}</div>}
          <div className="f-actions"><button className="f-btn" onClick={() => setMode(null)}>Back</button><button className="f-btn ok" onClick={save}>Save delivery</button></div>
        </div>
      )}

      {open && !msg && mode === 'failed' && (
        <div className="f-card static">
          <div className="f-chips">{DELIVERY_FAIL_REASONS.map((r) => <button key={r} type="button" className={`f-chip ${reason === r ? 'on' : ''}`} onClick={() => setReason(r)}>{r}</button>)}</div>
          <label style={{ marginTop: 10 }}>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Or type the reason" /></label>
          {err && <div className="f-err">{err}</div>}
          <div className="f-actions"><button className="f-btn" onClick={() => setMode(null)}>Back</button><button className="f-btn bad" onClick={save}>Save</button></div>
        </div>
      )}
    </FieldShell>
  );
}
