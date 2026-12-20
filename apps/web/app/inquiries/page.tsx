'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';
import { label, SOURCES, STAGES } from '@/lib/crm';

const blank = () => ({ source: 'PHONE', companyName: '', contactName: '', phone: '', email: '', city: '', state: '', destinations: '', monthlyShipments: '', expectedRevenue: '', requirement: '', assignedToId: '' });

function Inquiries() {
  const router = useRouter();
  const sp = useSearchParams();
  const status = sp.get('status') ?? 'NEW,CONTACTED,QUOTED,NEGOTIATION';
  const list = useApi<any[]>(`/inquiries?status=${status}`);
  const staff = useApi<any[]>('/staff');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank());
  const act = useAction();

  async function save(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
    body.destinations = f.destinations.split(/[ ,]+/).filter(Boolean);
    const r = await act.run(() => api('/inquiries', { body }));
    if (r) router.push(`/inquiries/${r.id}`);
  }

  const tabs: [string, string][] = [['Open', 'NEW,CONTACTED,QUOTED,NEGOTIATION'], ...STAGES.map((s) => [label(s), s] as [string, string])];
  return (
    <Shell title="Sales inquiries">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Sales inquiries</h1>
        <div className="spacer" />
        {can('crm:create') && <button className="primary" onClick={() => setOpen(!open)}>{open ? 'Close form' : 'New inquiry'}</button>}
      </div>
      {open && (
        <form className="panel" onSubmit={save}>
          <h2>New inquiry</h2>
          <div className="row">
            <label>Company<input value={f.companyName} onChange={(e) => setF({ ...f, companyName: e.target.value })} required /></label>
            <label>Contact person<input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} required /></label>
            <label>Phone<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required minLength={5} /></label>
            <label>Email<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
            <label>City<input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
            <label>State<input value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} /></label>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <label>Source<select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>{SOURCES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
            <label>Destinations<input value={f.destinations} onChange={(e) => setF({ ...f, destinations: e.target.value.toUpperCase() })} placeholder="AU, NZ, US" /></label>
            <label>Shipments / month<input type="number" min="0" value={f.monthlyShipments} onChange={(e) => setF({ ...f, monthlyShipments: e.target.value })} /></label>
            <label>Expected ₹ / month<input type="number" min="0" value={f.expectedRevenue} onChange={(e) => setF({ ...f, expectedRevenue: e.target.value })} /></label>
            <label>Sales person<select value={f.assignedToId} onChange={(e) => setF({ ...f, assignedToId: e.target.value })}><option value="">— me —</option>{staff.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
          </div>
          <label style={{ marginTop: 8 }}>Requirement<textarea rows={2} value={f.requirement} onChange={(e) => setF({ ...f, requirement: e.target.value })} /></label>
          <ErrorBox error={act.error} />
          <button className="primary" style={{ marginTop: 8 }} disabled={act.busy}>Save inquiry</button>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          {tabs.map(([l, v]) => <Link key={v} className={`button ${status === v ? 'on' : ''}`} href={`/inquiries?status=${v}`}>{l}</Link>)}
        </div>
        <ErrorBox error={list.error} />
        <table>
          <thead><tr><th>Inquiry</th><th>Date</th><th>Company</th><th>Contact</th><th>City</th><th>Dest.</th><th className="r">₹ / month</th><th>Sales person</th><th>Next follow-up</th><th>Stage</th></tr></thead>
          <tbody>
            {list.data?.map((i) => {
              const next = i.followUps[0];
              return (
                <tr key={i.id}>
                  <td><Link href={`/inquiries/${i.id}`}>{i.inquiryNo}</Link></td><td>{fmt.date(i.createdAt)}</td><td>{i.companyName}</td>
                  <td>{i.contactName}<div className="muted">{i.phone}</div></td><td>{i.city}</td><td>{i.destinations.join(', ')}</td>
                  <td className="r">{i.expectedRevenue ? fmt.money(i.expectedRevenue) : '–'}</td><td>{i.assignedTo?.name}</td>
                  <td className={next && new Date(next.dueAt) < new Date() ? 'overdue' : ''}>{next ? `${fmt.dateTime(next.dueAt)} · ${next.mode}` : <span className="muted">none</span>}</td>
                  <td><Badge value={i.status} /></td>
                </tr>
              );
            })}
            {!list.data?.length && <tr><td colSpan={10} className="muted">No inquiries here.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}

export default function InquiriesPage() {
  return <Suspense><Inquiries /></Suspense>;
}
