'use client';

import Link from 'next/link';
import { useState } from 'react';
import FieldShell, { useField } from '@/components/FieldShell';
import { session } from '@/lib/api';
import { addressLine, inr, queuedCash, summarize } from '@/lib/field';

const PICK_LABEL: Record<string, string> = { ASSIGNED: 'To pick', PICKED: 'Picked', FAILED: 'Not picked' };
const DEL_LABEL: Record<string, string> = { PENDING: 'To deliver', DELIVERED: 'Delivered', UNDELIVERED: 'Not delivered' };

export default function FieldHome() {
  const f = useField();
  const w = f.work;
  const [tab, setTab] = useState<'pickups' | 'deliveries' | null>(null);
  if (!w) return <FieldShell title="My work"><p className="f-muted">{f.busy ? 'Loading…' : 'Connect to the internet once to download your work.'}</p></FieldShell>;
  const s = summarize(w);
  const active = tab ?? (w.canDeliver && (!w.canPickup || s.deliveriesOpen >= s.pickupsOpen) ? 'deliveries' : 'pickups');
  const pickups = w.sheets.flatMap((sh: any) => sh.pickups.map((p: any) => ({ ...p, sheetNo: sh.sheetNo })));
  const items = w.runs.flatMap((r: any) => r.items.map((i: any) => ({ ...i, drsNo: r.drsNo })));
  const order = (a: any, b: any, open: string) => Number(b.status === open || b.result === open) - Number(a.status === open || a.result === open);

  return (
    <FieldShell title={`Hi, ${w.user.name.split(' ')[0]}`}>
      <div className="f-tiles">
        {w.canPickup && <button className={`f-tile ${active === 'pickups' ? 'on' : ''}`} onClick={() => setTab('pickups')}><b>{s.pickupsOpen}</b><span>pickups left</span><small>{s.pickupsDone} picked</small></button>}
        {w.canDeliver && <button className={`f-tile ${active === 'deliveries' ? 'on' : ''}`} onClick={() => setTab('deliveries')}><b>{s.deliveriesOpen}</b><span>deliveries left</span><small>{s.delivered} delivered · {s.undelivered} not</small></button>}
      </div>
      <Link href="/field/day" className="f-daylink">
        <span><b>Today's summary</b><small>Day report · cash hand-over</small></span>
        <span className="amt">{inr(Number(w.summary?.cashInHand ?? 0) + queuedCash().filter((c) => c.mode === 'CASH').reduce((a, c) => a + Number(c.amount), 0))}<small>cash in hand</small></span>
      </Link>

      {active === 'pickups' && (
        <section>
          {w.sheets.map((sh: any) => <div key={sh.id} className="f-sub">Sheet {sh.sheetNo} · {sh.hub.code}</div>)}
          {pickups.sort((a: any, b: any) => order(a, b, 'ASSIGNED')).map((p: any) => (
            <Link key={p.id} href={`/field/pickup/${p.id}`} className={`f-card ${p.status !== 'ASSIGNED' ? 'done' : ''}`}>
              <div className="f-row"><b>{p.customer.name}</b><span className={`f-pill ${p.status}`}>{PICK_LABEL[p.status] ?? p.status}{p.queued ? ' · saved' : ''}</span></div>
              <div className="f-muted">{addressLine(p.address)}</div>
              <div className="f-row f-small"><span>{p.pickupNo}{p.timeSlot ? ` · ${p.timeSlot}` : ''}</span><span>{p.pieces} pcs{p.weight ? ` · ${Number(p.weight)} kg` : ''}{p.priority ? ' · ⚑ urgent' : ''}</span></div>
            </Link>
          ))}
          {!pickups.length && <p className="f-empty">No pickups assigned to you.</p>}
        </section>
      )}

      {active === 'deliveries' && (
        <section>
          {w.runs.map((r: any) => <div key={r.id} className="f-sub">DRS {r.drsNo} · {r.hub.code}{r.vehicleNo ? ` · ${r.vehicleNo}` : ''}</div>)}
          {items.sort((a: any, b: any) => order(a, b, 'PENDING')).map((i: any) => (
            <Link key={i.id} href={`/field/delivery/${i.id}`} className={`f-card ${i.result !== 'PENDING' ? 'done' : ''}`}>
              <div className="f-row"><b>{i.shipment.consignee?.name}</b><span className={`f-pill ${i.result}`}>{DEL_LABEL[i.result] ?? i.result}{i.queued ? ' · saved' : ''}</span></div>
              <div className="f-muted">{addressLine(i.shipment.consignee)}</div>
              <div className="f-row f-small">
                <span>{i.shipment.awbNo} · {i.shipment.pieces} pcs</span>
                <span>{i.shipment.paymentMode === 'TOPAY' && i.result === 'PENDING' ? <b className="f-cod">Collect cash</b> : i.shipment.paymentMode === 'TOPAY' && i.result === 'DELIVERED' && !i.cash ? <b className="f-cod">Enter cash</b> : i.cash ? <span>{inr(i.cash.amount)} {i.cash.mode === 'UPI' ? 'UPI' : 'cash'}</span> : i.result === 'DELIVERED' && !i.hasPod ? <b className="f-cod">POD photo missing</b> : ''}</span>
              </div>
            </Link>
          ))}
          {!items.length && <p className="f-empty">No deliveries out with you. The hub hands them over on a DRS.</p>}
        </section>
      )}
      <div className="f-foot">
        <span className="f-muted">{w.fetchedAt ? `Updated ${new Date(w.fetchedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
        <button className="f-link" onClick={() => { session.clear(); location.href = '/login'; }}>Sign out</button>
      </div>
    </FieldShell>
  );
}
