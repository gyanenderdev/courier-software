'use client';

import { useState } from 'react';
import { ErrorBox, useApi } from '@/components/ui';
import { CHANNEL_LABEL } from '@/lib/alerts';
import { qs } from '@/lib/reports';

const PERIODS = [['today', 'Today'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month'], ['custom', 'Dates']] as const;

/** ITD notifications dashboard: messages per channel and status, by event and by day. */
export default function AlertDashboard() {
  const [period, setPeriod] = useState<string>('today');
  const [range, setRange] = useState({ from: '', to: '' });
  const ready = period !== 'custom' || (range.from && range.to);
  const d = useApi<any>(ready ? `/notifications/dashboard?${qs({ period, ...(period === 'custom' ? range : {}) })}` : null);
  const max = Math.max(1, ...(d.data?.days ?? []).map((x: any) => x.total));

  return (
    <div className="panel">
      <div className="row" style={{ marginBottom: 10 }}>
        <h2 style={{ margin: 0 }}>Dashboard</h2>
        <div className="seg">
          {PERIODS.map(([k, l]) => <button key={k} type="button" className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{l}</button>)}
        </div>
        {period === 'custom' && (
          <>
            <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
            <input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </>
        )}
        <div className="spacer" />
        {d.data && <span className="muted">{d.data.from === d.data.to ? d.data.from : `${d.data.from} to ${d.data.to}`}</span>}
      </div>
      <ErrorBox error={d.error} />
      {d.data && (
        <>
          <div className="nd-grid">
            {Object.entries(d.data.channels).map(([ch, c]: [string, any]) => (
              <div key={ch} className="nd-card">
                <div className="muted">{CHANNEL_LABEL[ch] ?? ch}</div>
                <div className="nd-total">{c.total}</div>
                <div className="nd-split">
                  <span>Sent <b>{c.SENT}</b></span><span>Queued <b>{c.QUEUED}</b></span><span className={c.FAILED ? 'neg' : ''}>Failed <b>{c.FAILED}</b></span><span>Skipped <b>{c.SKIPPED}</b></span>
                </div>
              </div>
            ))}
          </div>
          {d.data.days.length > 1 && (
            <div title="Messages per day">
              <div className="nd-bars">{d.data.days.map((x: any) => <span key={x.date} title={`${x.date}: ${x.total}`} style={{ height: `${(x.total / max) * 100}%` }} />)}</div>
            </div>
          )}
          {d.data.events.length > 0 && (
            <table className="dense" style={{ marginTop: 10 }}>
              <thead><tr><th>Event</th><th className="r">Email</th><th className="r">SMS</th><th className="r">WhatsApp</th><th className="r">Total</th></tr></thead>
              <tbody>{d.data.events.map((e: any) => <tr key={e.event}><td>{e.label}</td><td className="r">{e.EMAIL}</td><td className="r">{e.SMS}</td><td className="r">{e.WHATSAPP}</td><td className="r"><b>{e.total}</b></td></tr>)}</tbody>
            </table>
          )}
          {!d.data.events.length && <p className="muted" style={{ margin: 0 }}>No messages in this period.</p>}
        </>
      )}
    </div>
  );
}
