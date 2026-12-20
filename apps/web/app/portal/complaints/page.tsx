'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import PortalShell from '@/components/PortalShell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, fmt } from '@/lib/api';
import { TICKET_TYPES } from '@/lib/portal';

function Complaints() {
  const sp = useSearchParams();
  const router = useRouter();
  const list = useApi<any[]>('/portal/tickets');
  const [open, setOpen] = useState(!!sp.get('awb'));
  const [f, setF] = useState({ awbNo: sp.get('awb') ?? '', category: 'DELAY', priority: 'MEDIUM', subject: '', description: '', contactPhone: '' });
  const act = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
    const r = await act.run(() => api('/portal/tickets', { body }));
    if (r) router.push(`/portal/complaints/${r.id}`);
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Complaints</h1>
        <div className="spacer" />
        {!open && <button className="primary" onClick={() => setOpen(true)}>Raise a complaint</button>}
      </div>
      <ErrorBox error={act.error || list.error} />
      {open && (
        <form className="panel" onSubmit={submit}>
          <div className="grid4">
            <label>AWB no.<input value={f.awbNo} onChange={(e) => setF({ ...f, awbNo: e.target.value.toUpperCase() })} placeholder="If about a shipment" /></label>
            <label>Problem *<select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{TICKET_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label>How urgent<select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="LOW">Low</option><option value="MEDIUM">Normal</option><option value="HIGH">Urgent</option></select></label>
            <label>Call me on<input value={f.contactPhone} onChange={(e) => setF({ ...f, contactPhone: e.target.value })} /></label>
          </div>
          <div style={{ height: 8 }} />
          <label>Subject *<input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required minLength={3} /></label>
          <div style={{ height: 8 }} />
          <label>Details<textarea rows={4} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
          <div className="row" style={{ marginTop: 12 }}>
            <div className="spacer" />
            <button type="button" onClick={() => setOpen(false)}>Close</button>
            <button className="primary" disabled={act.busy}>{act.busy ? 'Sending…' : 'Submit complaint'}</button>
          </div>
        </form>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>Ticket</th><th>Opened</th><th>AWB</th><th>Problem</th><th>Subject</th><th>Handled by</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.map((t) => (
              <tr key={t.id}>
                <td><Link href={`/portal/complaints/${t.id}`}>{t.ticketNo}</Link></td><td>{fmt.dateTime(t.createdAt)}</td><td>{t.shipment?.awbNo}</td>
                <td>{TICKET_TYPES.find(([v]) => v === t.category)?.[1] ?? t.category}</td><td>{t.subject}</td><td>{t.handledBy ?? '–'}</td><td><Badge value={t.status} /></td>
              </tr>
            ))}
            {list.data && !list.data.length && <tr><td colSpan={7} className="muted">No complaints. Good news!</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function PortalComplaints() {
  return <PortalShell title="Complaints"><Suspense><Complaints /></Suspense></PortalShell>;
}
