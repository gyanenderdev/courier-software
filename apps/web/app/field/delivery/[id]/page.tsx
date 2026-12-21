'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import FieldShell, { useField } from '@/components/FieldShell';
import { addressLine, compressPhoto, DELIVERY_FAIL_REASONS, inr, mapsUrl, queue, queueCash, RELATIONS, telUrl, toPayAmount } from '@/lib/field';

export default function FieldDelivery() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const f = useField();
  const run = f.work?.runs.find((r: any) => r.items.some((i: any) => i.id === id));
  const it = run?.items.find((i: any) => i.id === id);
  const [mode, setMode] = useState<'delivered' | 'failed' | null>(null);
  const [receiver, setReceiver] = useState('');
  const [relation, setRelation] = useState('Self');
  const [otp, setOtp] = useState('');
  const [codOk, setCodOk] = useState(false);
  const [reason, setReason] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [cashAmt, setCashAmt] = useState('');
  const [cashMode, setCashMode] = useState<'CASH' | 'UPI'>('CASH');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!it) return <FieldShell title="Delivery" back="/field"><p className="f-empty">{f.work ? 'This AWB is no longer on your delivery sheet.' : 'Loading…'}</p></FieldShell>;
  const s = it.shipment;
  const c = s.consignee ?? {};
  const open = it.result === 'PENDING' && !it.queued;
  const needPod = it.result === 'DELIVERED' && !it.hasPod && f.work.canUploadPod;
  const base = `/drs/${run.id}/items/${it.id}`;
  const toPay = s.paymentMode === 'TOPAY';
  const due = toPay ? toPayAmount(s.taxableAmount) : 0;
  const needCash = toPay && it.result === 'DELIVERED' && !it.cash && !it.queued;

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
    const amount = cashAmt === '' ? due : Number(cashAmt);
    const withCash = toPay && (mode === 'delivered' || needCash);
    if (withCash && !(amount > 0)) return setErr('Enter the amount collected');
    try {
      if (mode === 'delivered') {
        if (receiver.trim().length < 2) return setErr('Enter who received it');
        if (it.otpRequired && !/^\d{4}$/.test(otp.trim())) return setErr('Enter the 4-digit OTP the receiver got');
        if (it.codDue && !codOk) return setErr(`Collect the COD of ${inr(Number(it.codDue))} and tick "COD received"`);
        queue.add({ kind: 'delivery', ref: it.id, path: `${base}/result`, body: { result: 'DELIVERED', receiverName: receiver.trim(), relation, ...(it.otpRequired ? { otp: otp.trim() } : {}), ...(it.codDue ? { codCollected: true } : {}) }, label: `${s.awbNo} delivered` });
      } else if (mode === 'failed') {
        if (reason.trim().length < 3) return setErr('Pick or type a reason');
        queue.add({ kind: 'delivery', ref: it.id, path: `${base}/result`, body: { result: 'UNDELIVERED', reason: reason.trim() }, label: `${s.awbNo} not delivered` });
      }
      if (withCash) queueCash({ kind: 'TOPAY', mode: cashMode, amount, drsItemId: it.id }, it.id, `${s.awbNo} ${cashMode === 'UPI' ? 'UPI' : 'cash'} ${inr(amount)}`);
      if (photo && (mode === 'delivered' || needPod)) queue.add({ kind: 'pod', ref: it.id, path: `${base}/pod`, photo, label: `${s.awbNo} POD photo` });
    } catch (e) {
      return setErr((e as Error).message);
    }
    const r = await f.afterSave();
    setMsg(r.offline ? 'Saved on phone. It will be sent when the network is back.' : 'Done.');
    setTimeout(() => router.push('/field'), 900);
  }

  const cashInput = (
    <div className="f-cash">
      <div className="f-row"><b>Freight collected</b><span className="f-small">Due {inr(due)}</span></div>
      <div className="f-row" style={{ gap: 8, marginTop: 6 }}>
        <input inputMode="decimal" value={cashAmt} onChange={(e) => setCashAmt(e.target.value.replace(/[^\d.]/g, ''))} aria-label="Amount collected" placeholder={String(due)} style={{ flex: 1 }} />
        <div className="f-chips" style={{ margin: 0 }}>{(['CASH', 'UPI'] as const).map((m) => <button key={m} type="button" className={`f-chip ${cashMode === m ? 'on' : ''}`} onClick={() => setCashMode(m)}>{m === 'CASH' ? 'Cash' : 'UPI'}</button>)}</div>
      </div>
      {cashMode === 'UPI' && <div className="f-small">UPI goes straight to the company account; nothing to hand over.</div>}
    </div>
  );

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
        {toPay && <div className="f-cod-box">To-pay shipment: collect {inr(due)} (₹ {Number(s.taxableAmount).toLocaleString('en-IN')} + GST) before handing over</div>}
        <div className="f-actions">
          {c.phone && <a className="f-btn" href={telUrl(c.phone)}>📞 Call</a>}
          <a className="f-btn" href={mapsUrl(c)} target="_blank" rel="noreferrer">📍 Map</a>
        </div>
      </div>

      {!open && (
        <div className={`f-result ${it.result}`}>
          {it.result === 'DELIVERED' ? `Delivered to ${it.receiverName ?? ''}` : `Not delivered: ${it.reason ?? ''}`}
          {it.cash && <div className="f-small">{it.cash.mode === 'UPI' ? 'UPI' : 'Cash'} collected: {inr(it.cash.amount)}{it.cash.queued ? ' (saved on phone)' : ''}</div>}
          {it.queued && <div className="f-small">Saved on phone{it.queueError ? `, but the office refused it: ${it.queueError}` : ', sending when online'}</div>}
        </div>
      )}
      {msg && <div className="f-result DELIVERED">{msg}</div>}

      {!msg && needCash && (
        <div className="f-card static">
          <b className="f-cod">Cash entry missing</b>
          {cashInput}
          {err && <div className="f-err">{err}</div>}
          <div className="f-actions"><button className="f-btn ok" onClick={save}>Save amount</button></div>
        </div>
      )}

      {!msg && needPod && !it.queued && !needCash && (
        <div className="f-card static">
          <b>POD photo missing</b>
          {photoInput}
          {err && <div className="f-err">{err}</div>}
          <div className="f-actions"><button className="f-btn ok" disabled={!photo} onClick={save}>Upload photo</button></div>
        </div>
      )}

      {open && !msg && !mode && (
        <div className="f-big-actions">
          <button className="f-btn ok big" onClick={() => { setMode('delivered'); setReceiver(c.name ?? ''); if (toPay) setCashAmt(due.toFixed(2)); }}>Delivered</button>
          <button className="f-btn bad big" onClick={() => setMode('failed')}>Not delivered</button>
        </div>
      )}

      {open && !msg && mode === 'delivered' && (
        <div className="f-card static">
          <label>Received by<input value={receiver} onChange={(e) => setReceiver(e.target.value)} /></label>
          {it.otpRequired && <label>Delivery OTP (ask the receiver)<input inputMode="numeric" maxLength={4} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} /></label>}
          {it.codDue && <label className="inline-check"><input type="checkbox" checked={codOk} onChange={(e) => setCodOk(e.target.checked)} /> COD received: {inr(Number(it.codDue))}</label>}
          <div className="f-chips" style={{ marginTop: 8 }}>{RELATIONS.map((r) => <button key={r} type="button" className={`f-chip ${relation === r ? 'on' : ''}`} onClick={() => setRelation(r)}>{r}</button>)}</div>
          {toPay && cashInput}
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
