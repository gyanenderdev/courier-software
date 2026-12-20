'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const TABS: [string, string][] = [['Today', 'today'], ['Missed', 'overdue'], ['Upcoming', 'upcoming'], ['Done', 'done']];

function FollowUps() {
  const sp = useSearchParams();
  const when = sp.get('when') ?? 'today';
  const mine = sp.get('all') !== 'true';
  const list = useApi<any[]>(`/follow-ups?when=${when}${mine ? '&mine=true' : ''}`);
  const act = useAction();

  async function done(id: string) {
    const outcome = window.prompt('What happened on this follow-up?');
    if (outcome) { await act.run(() => api(`/follow-ups/${id}/done`, { body: { outcome } })); void list.reload(); }
  }

  return (
    <Shell title="Follow-ups">
      <h1>Follow-ups</h1>
      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          {TABS.map(([l, v]) => <Link key={v} className={`button ${when === v ? 'on' : ''}`} href={`/follow-ups?when=${v}${mine ? '' : '&all=true'}`}>{l}</Link>)}
          <div className="spacer" />
          {can('crm:update') && <Link className="button" href={`/follow-ups?when=${when}${mine ? '&all=true' : ''}`}>{mine ? 'Show everyone' : 'Only mine'}</Link>}
        </div>
        <ErrorBox error={list.error ?? act.error} />
        <table>
          <thead><tr><th>When</th><th>Mode</th><th>About</th><th>Phone</th><th>Purpose</th><th>Outcome</th>{!mine && <th>Staff</th>}<th /></tr></thead>
          <tbody>
            {list.data?.map((f) => (
              <tr key={f.id}>
                <td className={f.overdue ? 'overdue' : ''}>{fmt.dateTime(f.dueAt)}</td><td>{f.mode}</td>
                <td>
                  {f.inquiry ? <Link href={`/inquiries/${f.inquiry.id}`}>{f.inquiry.companyName}</Link> : f.ticket ? <Link href={`/tickets/${f.ticket.id}`}>{f.ticket.ticketNo} · {f.ticket.subject}</Link> : f.customer ? `${f.customer.code} · ${f.customer.name}` : '–'}
                  {f.inquiry && <> <Badge value={f.inquiry.status} /></>}
                </td>
                <td>{f.inquiry?.phone ?? f.customer?.phone ?? ''}</td><td>{f.purpose}</td><td>{f.outcome ?? ''}</td>
                {!mine && <td>{f.assignedTo.name}</td>}
                <td>{!f.doneAt && <button className="link" onClick={() => done(f.id)}>Mark done</button>}</td>
              </tr>
            ))}
            {!list.data?.length && <tr><td colSpan={8} className="muted">Nothing here.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}

export default function FollowUpsPage() {
  return <Suspense><FollowUps /></Suspense>;
}
