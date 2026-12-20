'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';
import { CATEGORIES, PRIORITIES } from '@/lib/crm';

const VIEWS: [string, string][] = [['Open', 'status=OPEN,IN_PROGRESS,WAITING_CUSTOMER'], ['Mine', 'mine=true&status=OPEN,IN_PROGRESS,WAITING_CUSTOMER'], ['Past SLA', 'overdue=true'], ['Unassigned', 'unassigned=true&status=OPEN,IN_PROGRESS,WAITING_CUSTOMER'], ['Resolved', 'status=RESOLVED,CLOSED'], ['All', '']];

function Tickets() {
  const router = useRouter();
  const sp = useSearchParams();
  const awb = sp.get('awb') ?? '';
  const filter = new URLSearchParams(sp.toString());
  filter.delete('awb');
  const qs = filter.toString() || VIEWS[0][1];
  const list = useApi<any[]>(`/tickets?${qs}`);
  const customers = useApi<{ items: any[] }>(can('customers:view') ? '/customers?pageSize=500' : null);
  const staff = useApi<any[]>('/staff');
  const [open, setOpen] = useState(!!awb);
  const [f, setF] = useState({ awbNo: awb, customerId: '', category: 'DELAY', priority: 'MEDIUM', subject: '', description: '', contactName: '', contactPhone: '', assignedToId: '' });
  const act = useAction();

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
    const r = await act.run(() => api('/tickets', { body }));
    if (r) router.push(`/tickets/${r.id}`);
  }

  return (
    <Shell title="Complaints">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Complaints</h1>
        <div className="spacer" />
        {can('crm:create') && <button className="primary" onClick={() => setOpen(!open)}>{open ? 'Close form' : 'New complaint'}</button>}
      </div>
      {open && (
        <form className="panel" onSubmit={save}>
          <h2>New complaint</h2>
          <div className="row">
            <label>AWB / forwarding no.<input value={f.awbNo} onChange={(e) => setF({ ...f, awbNo: e.target.value })} placeholder="optional" /></label>
            {!f.awbNo && <label>Customer<select value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value })}><option value="">— walk-in / unknown —</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>}
            <label>Type<select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}</select></label>
            <label>Priority<select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{PRIORITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>Assign to<select value={f.assignedToId} onChange={(e) => setF({ ...f, assignedToId: e.target.value })}><option value="">— later —</option>{staff.data?.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role.name})</option>)}</select></label>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <label style={{ flex: 2, minWidth: 260 }}>Subject<input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required minLength={3} /></label>
            <label>Caller name<input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></label>
            <label>Caller phone<input value={f.contactPhone} onChange={(e) => setF({ ...f, contactPhone: e.target.value })} /></label>
          </div>
          <label style={{ marginTop: 8 }}>Details<textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
          <ErrorBox error={act.error} />
          <div className="row" style={{ marginTop: 8 }}><button className="primary" disabled={act.busy}>Open complaint</button><span className="muted">SLA: urgent 4h · high 24h · medium 48h · low 72h</span></div>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          {VIEWS.map(([label, v]) => <Link key={label} className={`button ${qs === v || (!filter.toString() && v === VIEWS[0][1]) ? 'on' : ''}`} href={`/tickets${v ? '?' + v : '?'}`}>{label}</Link>)}
        </div>
        <ErrorBox error={list.error} />
        <table>
          <thead><tr><th>Ticket</th><th>Opened</th><th>Customer</th><th>AWB</th><th>Type</th><th>Subject</th><th>Priority</th><th>Assigned</th><th>Due</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.map((t) => (
              <tr key={t.id}>
                <td><Link href={`/tickets/${t.id}`}>{t.ticketNo}</Link></td><td>{fmt.date(t.createdAt)}</td><td>{t.customer?.name ?? '–'}</td>
                <td>{t.shipment ? <Link href={`/shipments/${t.shipment.awbNo}`}>{t.shipment.awbNo}</Link> : '–'}</td>
                <td>{t.category.replace(/_/g, ' ')}</td><td>{t.subject}</td><td><Badge value={t.priority} /></td><td>{t.assignedTo?.name ?? <span className="muted">unassigned</span>}</td>
                <td className={t.overdue ? 'overdue' : ''}>{fmt.dateTime(t.dueAt)}</td><td><Badge value={t.status} /></td>
              </tr>
            ))}
            {!list.data?.length && <tr><td colSpan={10} className="muted">No complaints here.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}

export default function TicketsPage() {
  return <Suspense><Tickets /></Suspense>;
}
