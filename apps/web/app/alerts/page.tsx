'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';
import { CHANNEL_LABEL, RECIPIENT_LABEL } from '@/lib/alerts';
import { qs } from '@/lib/reports';
import AlertDashboard from '@/components/AlertDashboard';

export default function AlertLog() {
  const [f, setF] = useState({ status: '', channel: '', q: '' });
  const [page, setPage] = useState(1);
  const status = useApi<any>('/notifications/status');
  const list = useApi<{ items: any[]; total: number; pageSize: number }>(`/notifications?${qs({ ...f, page: String(page) })}`);
  const [open, setOpen] = useState<string | null>(null);
  const act = useAction();
  const edit = can('notifications:update');
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const reload = () => Promise.all([list.reload(), status.reload()]);

  return (
    <Shell title="Alerts">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Alerts</h1>
        <div className="spacer" />
        <Link href="/alerts/templates" className="btn">Message templates</Link>
        {edit && <button className="primary" disabled={act.busy} onClick={() => act.run(async () => { await api('/notifications/run', { method: 'POST' }); await reload(); })}>{act.busy ? 'Sending…' : 'Send pending now'}</button>}
      </div>
      <ErrorBox error={act.error || list.error || status.error} />
      <AlertDashboard />
      {status.data && (
        <div className="grid4" style={{ marginBottom: 16 }}>
          {status.data.channels.map((c: any) => (
            <div key={c.channel} className="panel kpi">
              <span className="muted">{CHANNEL_LABEL[c.channel]}</span>
              <b style={{ fontSize: 18 }} className={c.on ? '' : 'neg'}>{!c.on ? 'Off' : c.testMode ? 'Test mode' : `On (${c.driver})`}</b>
            </div>
          ))}
          <div className="panel kpi">
            <span className="muted">Last 24 hours</span>
            <b style={{ fontSize: 18 }}>{status.data.last24h.SENT ?? 0} sent · {status.data.last24h.FAILED ?? 0} failed · {status.data.last24h.QUEUED ?? 0} waiting</b>
          </div>
        </div>
      )}
      {status.data?.channels.some((c: any) => !c.on || c.testMode) && (
        <p className="muted" style={{ marginTop: -6 }}>Channels in test mode record messages here but do not send them. Switching a channel on needs the provider account set up on the server.</p>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          <input placeholder="AWB, email or mobile" value={f.q} onChange={set('q')} style={{ width: 240 }} />
          <select value={f.channel} onChange={set('channel')}><option value="">All channels</option>{Object.entries(CHANNEL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select value={f.status} onChange={set('status')}><option value="">All results</option>{['SENT', 'QUEUED', 'FAILED', 'SKIPPED'].map((s) => <option key={s}>{s}</option>)}</select>
        </div>
        <table>
          <thead><tr><th>When</th><th>Alert</th><th>Channel</th><th>To</th><th>AWB</th><th>Result</th><th></th></tr></thead>
          <tbody>
            {list.data?.items.map((n) => (
              <Fragment key={n.id}>
                <tr key={n.id} onClick={() => setOpen(open === n.id ? null : n.id)} style={{ cursor: 'pointer' }}>
                  <td>{fmt.dateTime(n.createdAt)}</td>
                  <td>{n.event.replace(/_/g, ' ').toLowerCase().replace(/^./, (c: string) => c.toUpperCase())}<div className="muted" style={{ fontSize: 12 }}>{RECIPIENT_LABEL[n.recipient]}</div></td>
                  <td>{CHANNEL_LABEL[n.channel]}</td>
                  <td>{n.to}</td>
                  <td>{n.awbNo && <Link href={`/shipments/${n.awbNo}`} onClick={(e) => e.stopPropagation()}>{n.awbNo}</Link>}</td>
                  <td><Badge value={n.status} />{n.error && <div className="muted" style={{ fontSize: 12, maxWidth: 260 }}>{n.error}</div>}</td>
                  <td>{edit && n.status === 'FAILED' && <button className="link" onClick={(e) => { e.stopPropagation(); void act.run(async () => { await api(`/notifications/${n.id}/retry`, { method: 'POST' }); await reload(); }); }}>Send again</button>}</td>
                </tr>
                {open === n.id && (
                  <tr key={n.id + '-body'}><td colSpan={7} style={{ background: '#f8fafc' }}>
                    {n.subject && <b>{n.subject}<br /></b>}
                    <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{n.body}</div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Attempts {n.attempts}{n.sentAt ? ` · sent ${fmt.dateTime(n.sentAt)}` : ''}{n.providerRef ? ` · ref ${n.providerRef}` : ''}</div>
                  </td></tr>
                )}
              </Fragment>
            ))}
            {list.data && !list.data.items.length && <tr><td colSpan={7} className="muted">No alerts yet.</td></tr>}
          </tbody>
        </table>
        {pages > 1 && (
          <div className="row" style={{ marginTop: 10 }}>
            <span className="muted">{list.data?.total} messages</span><div className="spacer" />
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {pages}</span><button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        )}
      </div>
    </Shell>
  );
}
