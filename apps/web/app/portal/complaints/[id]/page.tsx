'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useState } from 'react';
import PortalShell from '@/components/PortalShell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, fmt } from '@/lib/api';
import { TICKET_TYPES } from '@/lib/portal';

export default function PortalComplaint() {
  const { id } = useParams<{ id: string }>();
  const { data: t, error, setData } = useApi<any>(`/portal/tickets/${id}`);
  const [body, setBody] = useState('');
  const act = useAction();
  if (!t) return <PortalShell><ErrorBox error={error} /></PortalShell>;
  const closed = t.status === 'CLOSED';

  async function reply(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api(`/portal/tickets/${t.id}/comments`, { body: { body } }));
    if (r) { setData(r); setBody(''); }
  }

  return (
    <PortalShell title={t.ticketNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>{t.ticketNo} · {t.subject}</h1>
        <Badge value={t.status} />
      </div>
      <ErrorBox error={act.error} />
      <div className="grid2">
        <div className="panel kv">
          <div>Problem</div><div>{TICKET_TYPES.find(([v]) => v === t.category)?.[1] ?? t.category}</div>
          <div>AWB</div><div>{t.shipment ? <Link href={`/portal/shipments/${t.shipment.awbNo}`}>{t.shipment.awbNo}</Link> : '–'}</div>
          <div>Opened</div><div>{fmt.dateTime(t.createdAt)}</div>
          <div>Handled by</div><div>{t.handledBy ?? 'Being assigned'}</div>
          {t.description && <><div>Details</div><div style={{ whiteSpace: 'pre-wrap' }}>{t.description}</div></>}
          {t.resolution && <><div>Resolution</div><div style={{ whiteSpace: 'pre-wrap' }}>{t.resolution}</div></>}
        </div>
        <div className="panel">
          <h2>Conversation</h2>
          <ul className="thread">
            {t.comments.map((c: any) => (
              <li key={c.id} className={c.system ? 'system' : ''}>
                {c.system ? <>{fmt.dateTime(c.createdAt)} · {c.body}</> : <><div className="meta">{c.userName} · {fmt.dateTime(c.createdAt)}</div><div style={{ whiteSpace: 'pre-wrap' }}>{c.body}</div></>}
              </li>
            ))}
            {!t.comments.length && <li className="system">No replies yet. We will update you here.</li>}
          </ul>
          {!closed && (
            <form onSubmit={reply}>
              <label>Your reply<textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} required /></label>
              <div className="row" style={{ marginTop: 8 }}><div className="spacer" /><button className="primary" disabled={act.busy}>Send</button></div>
            </form>
          )}
        </div>
      </div>
    </PortalShell>
  );
}
