'use client';

import Link from 'next/link';
import Shell from '@/components/Shell';
import { ErrorBox, useApi } from '@/components/ui';
import { fmt } from '@/lib/api';

const STAGES = ['NEW', 'CONTACTED', 'QUOTED', 'NEGOTIATION'];

export default function CrmDashboard() {
  const { data: s, error } = useApi<any>('/crm/summary');
  const today = useApi<any[]>('/follow-ups?when=today&mine=true');
  const cats = Object.entries(s?.tickets.last30ByCategory ?? {}) as [string, number][];
  const max = Math.max(1, ...cats.map(([, n]) => n));
  return (
    <Shell title="CRM">
      <h1>CRM dashboard</h1>
      <ErrorBox error={error} />
      {s && (
        <>
          <div className="tiles">
            <Link href="/tickets?status=OPEN,IN_PROGRESS,WAITING_CUSTOMER" className="panel tile IN_TRANSIT"><div className="muted">Open complaints</div><div className="stat">{s.tickets.open}</div></Link>
            <Link href="/tickets?overdue=true" className="panel tile ON_HOLD"><div className="muted">Past SLA</div><div className="stat">{s.tickets.overdue}</div></Link>
            <Link href="/tickets?unassigned=true" className="panel tile OUT_FOR_DELIVERY"><div className="muted">Unassigned</div><div className="stat">{s.tickets.unassigned}</div></Link>
            <Link href="/tickets?mine=true" className="panel tile IN_SCANNED"><div className="muted">Assigned to me</div><div className="stat">{s.tickets.mineOpen}</div></Link>
            <Link href="/follow-ups" className="panel tile TODAY"><div className="muted">Follow-ups today</div><div className="stat">{s.followUps.today}</div></Link>
            <Link href="/follow-ups?when=overdue" className="panel tile ON_HOLD"><div className="muted">Follow-ups missed</div><div className="stat">{s.followUps.overdue}</div></Link>
            <Link href="/tasks" className="panel tile BOOKED"><div className="muted">My open tasks</div><div className="stat">{s.tasks.open}</div></Link>
            <Link href="/tasks" className="panel tile ON_HOLD"><div className="muted">Tasks overdue</div><div className="stat">{s.tasks.overdue}</div></Link>
          </div>
          <div className="grid2">
            <div className="panel">
              <h2>Sales pipeline</h2>
              <div className="pipeline">
                {STAGES.map((k) => <Link key={k} href={`/inquiries?status=${k}`}><div><b>{s.inquiries.byStage[k]}</b>{k.charAt(0) + k.slice(1).toLowerCase()}</div></Link>)}
              </div>
              <p>Expected business in pipeline: <b>₹ {fmt.money(s.inquiries.pipelineValue)}</b> / month</p>
              <p className="muted">Last 90 days: {s.inquiries.won90} won, {s.inquiries.lost90} lost{s.inquiries.conversionRate90 !== null ? ` · ${s.inquiries.conversionRate90}% conversion` : ''}</p>
            </div>
            <div className="panel">
              <h2>Complaints by type (30 days)</h2>
              <div className="bars">
                {cats.length ? cats.sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                  <div key={k}><span>{k.replace(/_/g, ' ')}</span><span className="bar" style={{ width: `${(n / max) * 100}%` }} /><b>{n}</b></div>
                )) : <p className="muted">No complaints in the last 30 days.</p>}
              </div>
            </div>
          </div>
          <div className="panel">
            <h2>My follow-ups today</h2>
            <table>
              <thead><tr><th>Time</th><th>Mode</th><th>About</th><th>Phone</th><th>Purpose</th></tr></thead>
              <tbody>
                {today.data?.map((f) => (
                  <tr key={f.id}>
                    <td>{new Date(f.dueAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</td><td>{f.mode}</td>
                    <td>{f.inquiry ? <Link href={`/inquiries/${f.inquiry.id}`}>{f.inquiry.companyName}</Link> : f.ticket ? <Link href={`/tickets/${f.ticket.id}`}>{f.ticket.ticketNo}</Link> : f.customer?.name}</td>
                    <td>{f.inquiry?.phone ?? f.customer?.phone}</td><td>{f.purpose}</td>
                  </tr>
                ))}
                {!today.data?.length && <tr><td colSpan={5} className="muted">Nothing planned for today.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Shell>
  );
}
