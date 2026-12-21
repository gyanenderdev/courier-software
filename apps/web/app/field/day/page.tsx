'use client';

import { useCallback, useEffect, useState } from 'react';
import FieldShell, { useField } from '@/components/FieldShell';
import { api } from '@/lib/api';
import { inr, queuedCash, todayIST } from '@/lib/field';

const KIND: Record<string, string> = { TOPAY: 'To-pay', PICKUP: 'Pickup', OTHER: 'Other' };
const HO: Record<string, string> = { PENDING: 'Waiting for office', RECEIVED: 'Received', SHORT: 'Short' };
const time = (d: string) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

export default function FieldDay() {
  const f = useField();
  const [date, setDate] = useState(todayIST());
  const [day, setDay] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const today = date === todayIST();
  const unsent = queuedCash();

  const load = useCallback(async () => {
    setErr(null);
    try {
      setDay(await api(`/field/day?date=${date}`));
    } catch (e) {
      setErr(navigator.onLine ? (e as Error).message : 'No network. The day report needs the internet.');
    }
  }, [date]);
  useEffect(() => {
    void load();
  }, [load, f.work]);

  async function handover() {
    setBusy(true);
    setErr(null);
    try {
      const h = await api('/field/handover', { body: { remarks: remarks.trim() || undefined } });
      setMsg(`Handed over ${inr(h.amount)} (${h.handoverNo}). The office will count and confirm it.`);
      setConfirm(false);
      setRemarks('');
      await load();
      void f.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setErr(null);
    try {
      await api(`/field/cash/${id}`, { method: 'DELETE' });
      await load();
      void f.refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const s = day?.summary;
  return (
    <FieldShell title="Today's summary" back="/field">
      <div className="f-row" style={{ marginBottom: 10 }}>
        <input type="date" value={date} max={todayIST()} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Day" />
        {!today && <button className="f-link" onClick={() => setDate(todayIST())}>Today</button>}
      </div>
      {err && <div className="f-err">{err}</div>}
      {unsent.length > 0 && <div className="f-banner wait">{unsent.length} cash entr{unsent.length > 1 ? 'ies' : 'y'} ({inr(unsent.reduce((a, b) => a + Number(b.amount), 0))}) saved on phone, not sent yet.</div>}
      {!day && !err && <p className="f-muted">Loading…</p>}

      {s && (
        <>
          <div className="f-hand">
            <span>Cash in hand</span>
            <b>{inr(s.inHand)}</b>
            <small>Collected today {inr(s.collected)} · handed over {inr(s.handedOver)}</small>
          </div>
          {msg && <div className="f-result DELIVERED">{msg}</div>}
          {Number(s.inHand) > 0 && !confirm && <button className="f-btn ok big wide" onClick={() => { setMsg(null); setConfirm(true); }}>Hand over {inr(s.inHand)} to office</button>}
          {confirm && (
            <div className="f-card static">
              <b>Hand over {inr(s.inHand)}?</b>
              <div className="f-small">Give the cash to the office. They count it and confirm in the system.</div>
              <label style={{ marginTop: 8 }}>Note (optional)<input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="e.g. given to Ramesh at hub" /></label>
              <div className="f-actions"><button className="f-btn" onClick={() => setConfirm(false)}>Cancel</button><button className="f-btn ok" disabled={busy} onClick={handover}>{busy ? 'Saving…' : 'Confirm hand-over'}</button></div>
            </div>
          )}

          <div className="f-stats">
            <div><b>{s.pickupsDone}</b><span>Picked</span><small>{s.pickupPieces} pcs</small></div>
            <div><b>{s.pickupsFailed}</b><span>Not picked</span></div>
            <div><b>{s.delivered}</b><span>Delivered</span></div>
            <div><b>{s.undelivered}</b><span>Not delivered</span></div>
            <div className="cash"><b>{inr(s.cash)}</b><span>Cash</span></div>
            <div className="upi"><b>{inr(s.upi)}</b><span>UPI</span></div>
          </div>
          {s.toPayMissingCash > 0 && <div className="f-banner bad">{s.toPayMissingCash} to-pay deliver{s.toPayMissingCash > 1 ? 'ies' : 'y'} without a cash entry. Open {s.toPayMissingCash > 1 ? 'them' : 'it'} below and enter the amount.</div>}
          {s.podMissing > 0 && <div className="f-banner wait">{s.podMissing} delivered without a POD photo.</div>}

          <div className="f-sub">Cash and UPI entries</div>
          {day.entries.map((e: any) => (
            <div key={e.id} className="f-card static f-line">
              <div className="f-row"><b>{inr(e.amount)}</b><span className={`f-pill ${e.mode}`}>{e.mode === 'UPI' ? 'UPI' : e.handedOver ? 'Handed over' : 'Cash in hand'}</span></div>
              <div className="f-row f-small">
                <span>{KIND[e.kind]}{e.awbNo ? ` · ${e.awbNo}` : ''}{e.note ? ` · ${e.note}` : ''}</span>
                <span>{time(e.createdAt)}{!e.handedOver && today && <button className="f-link" style={{ marginLeft: 8 }} onClick={() => void remove(e.id)}>Remove</button>}</span>
              </div>
            </div>
          ))}
          {!day.entries.length && <p className="f-empty">No cash taken {today ? 'today' : 'this day'}.</p>}

          {day.handovers.length > 0 && <div className="f-sub">Hand-overs</div>}
          {day.handovers.map((h: any) => (
            <div key={h.id} className="f-card static f-line">
              <div className="f-row"><b>{inr(h.amount)}</b><span className={`f-pill HO-${h.status}`}>{HO[h.status] ?? h.status}</span></div>
              <div className="f-row f-small"><span>{h.handoverNo}{h.remarks ? ` · ${h.remarks}` : ''}</span><span>{time(h.createdAt)}</span></div>
              {h.status === 'SHORT' && <div className="f-small f-cod">Office received {inr(h.receivedAmt)}</div>}
            </div>
          ))}

          {day.deliveries.length > 0 && <div className="f-sub">Deliveries ({day.deliveries.length})</div>}
          {day.deliveries.map((d: any) => (
            <a key={d.id} href={`/field/delivery/${d.id}`} className="f-card f-line">
              <div className="f-row"><b>{d.awbNo}</b><span className={`f-pill ${d.result}`}>{d.result === 'DELIVERED' ? 'Delivered' : 'Not delivered'}</span></div>
              <div className="f-row f-small">
                <span>{d.consignee}{d.reason ? ` · ${d.reason}` : ''}</span>
                <span>{d.toPay !== null ? (d.cashEntered ? `To-pay ${inr(d.toPay)} ✓` : <b className="f-cod">To-pay: enter cash</b>) : d.result === 'DELIVERED' && !d.hasPod ? 'No POD' : ''}</span>
              </div>
            </a>
          ))}

          {day.pickups.length > 0 && <div className="f-sub">Pickups ({day.pickups.length})</div>}
          {day.pickups.map((p: any) => (
            <div key={p.id} className="f-card static f-line">
              <div className="f-row"><b>{p.customer}</b><span className={`f-pill ${p.status}`}>{p.status === 'PICKED' ? `Picked · ${p.pieces} pcs` : 'Not picked'}</span></div>
              <div className="f-small">{p.pickupNo}{p.reason ? ` · ${p.reason}` : ''}</div>
            </div>
          ))}
        </>
      )}
    </FieldShell>
  );
}
