'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';
import { CATEGORIES, label, localInput, MODES, PRIORITIES, TICKET_STATUSES } from '@/lib/crm';

export default function TicketPage() {
  const { id } = useParams<{ id: string }>();
  const { data: t, error, setData } = useApi<any>(`/tickets/${id}`);
  const staff = useApi<any[]>(can('crm:update') ? '/staff' : null);
  const [comment, setComment] = useState({ body: '', internal: false });
  const [resolution, setResolution] = useState<string | null>(null);
  const [fu, setFu] = useState({ dueAt: localInput(new Date(Date.now() + 2 * 3_600_000)), mode: 'CALL', purpose: '' });
  const act = useAction();
  if (!t) return <Shell><ErrorBox error={error} /></Shell>;
  const edit = can('crm:update');
  const patch = (body: Record<string, unknown>) => act.run(async () => setData(await api(`/tickets/${t.id}`, { method: 'PATCH', body })));

  async function addComment(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api(`/tickets/${t.id}/comments`, { body: comment }));
    if (r) { setData(r); setComment({ body: '', internal: false }); }
  }
  async function addFollowUp(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api('/follow-ups', { body: { ticketId: t.id, customerId: t.customer?.id, ...fu, dueAt: new Date(fu.dueAt).toISOString() } }));
    if (r) { setData(await api(`/tickets/${t.id}`)); setFu({ ...fu, purpose: '' }); }
  }

  return (
    <Shell title={t.ticketNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>{t.ticketNo} · {t.subject}</h1>
        <Badge value={t.status} /><Badge value={t.priority} />
      </div>
      <ErrorBox error={act.error} />
      <div className="grid2">
        <div className="panel kv">
          <div>Customer</div><div>{t.customer ? `${t.customer.code} · ${t.customer.name}` : '–'}</div>
          <div>AWB</div><div>{t.shipment ? <><Link href={`/shipments/${t.shipment.awbNo}`}>{t.shipment.awbNo}</Link> <Badge value={t.shipment.status} /> {t.shipment.destCity} {t.shipment.destCountry}</> : '–'}</div>
          <div>Type</div><div>{label(t.category)}{t.subType ? ` · ${t.subType}` : ''}</div>
          <div>Caller</div><div>{[t.contactName, t.contactPhone, t.contactEmail].filter(Boolean).join(' · ') || '–'}</div>
          <div>Opened</div><div>{fmt.dateTime(t.createdAt)}</div>
          <div>Due (SLA)</div><div className={t.overdue ? 'overdue' : ''}>{fmt.dateTime(t.dueAt)}{t.overdue ? ' · past SLA' : ''}</div>
          {t.resolvedAt && <><div>Resolved</div><div>{fmt.dateTime(t.resolvedAt)}</div></>}
          {t.description && <><div>Details</div><div style={{ whiteSpace: 'pre-wrap' }}>{t.description}</div></>}
        </div>
        <div className="panel">
          <h2>Handle</h2>
          {edit ? (
            <>
              <div className="row">
                <label>Assigned to<select value={t.assignedTo?.id ?? ''} onChange={(e) => patch({ assignedToId: e.target.value || null })}><option value="">— unassigned —</option>{staff.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
                <label>Priority<select value={t.priority} onChange={(e) => patch({ priority: e.target.value })}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select></label>
                <label>Type<select value={t.category} onChange={(e) => patch({ category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></label>
              </div>
              <label style={{ marginTop: 10 }}>Resolution<textarea rows={3} value={resolution ?? t.resolution ?? ''} onChange={(e) => setResolution(e.target.value)} placeholder="What was done for the customer" /></label>
              <div className="row" style={{ marginTop: 10 }}>
                {TICKET_STATUSES.filter((s) => s !== t.status).map((s) => (
                  <button key={s} className={s === 'RESOLVED' ? 'primary' : ''} disabled={act.busy} onClick={() => patch({ status: s, ...(resolution !== null ? { resolution } : {}) })}>{label(s)}</button>
                ))}
              </div>
            </>
          ) : (
            <p>Assigned to {t.assignedTo?.name ?? 'nobody yet'}.{t.resolution && <><br />Resolution: {t.resolution}</>}</p>
          )}
        </div>
      </div>
      <div className="grid2">
        <div className="panel">
          <h2>Conversation</h2>
          <ul className="thread">
            {t.comments.map((c: any) => (
              <li key={c.id} className={c.system ? 'system' : c.internal ? 'internal' : ''}>
                {c.system ? <>{fmt.dateTime(c.createdAt)} · {c.userName}: {c.body}</> : <><div className="meta">{c.userName} · {fmt.dateTime(c.createdAt)}{c.internal ? ' · internal note' : ''}</div><div style={{ whiteSpace: 'pre-wrap' }}>{c.body}</div></>}
              </li>
            ))}
          </ul>
          <form onSubmit={addComment}>
            <textarea rows={3} style={{ width: '100%' }} value={comment.body} onChange={(e) => setComment({ ...comment, body: e.target.value })} placeholder="Write an update" required />
            <div className="row" style={{ marginTop: 6, alignItems: 'center' }}>
              <label style={{ flexDirection: 'row', alignItems: 'center' }}><input type="checkbox" checked={comment.internal} onChange={(e) => setComment({ ...comment, internal: e.target.checked })} /> Internal note (customer won&apos;t see it)</label>
              <div className="spacer" /><button className="primary" disabled={act.busy}>Add</button>
            </div>
          </form>
        </div>
        <div className="panel">
          <h2>Follow-ups</h2>
          <table>
            <tbody>
              {t.followUps?.map((f: any) => <tr key={f.id}><td>{fmt.dateTime(f.dueAt)}</td><td>{f.mode}</td><td>{f.purpose}{f.outcome && <div className="muted">→ {f.outcome}</div>}</td><td>{f.assignedTo.name}</td><td>{f.doneAt ? <Badge value="DONE" /> : ''}</td></tr>)}
              {!t.followUps?.length && <tr><td className="muted">None planned.</td></tr>}
            </tbody>
          </table>
          {can('crm:create') && (
            <form className="row" style={{ marginTop: 10 }} onSubmit={addFollowUp}>
              <label>When<input type="datetime-local" value={fu.dueAt} onChange={(e) => setFu({ ...fu, dueAt: e.target.value })} required /></label>
              <label>Mode<select value={fu.mode} onChange={(e) => setFu({ ...fu, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></label>
              <label style={{ flex: 1 }}>Purpose<input value={fu.purpose} onChange={(e) => setFu({ ...fu, purpose: e.target.value })} required minLength={2} /></label>
              <button disabled={act.busy}>Plan</button>
            </form>
          )}
        </div>
      </div>
    </Shell>
  );
}
