'use client';

import Link from 'next/link';
import { useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';
import { qs } from '@/lib/reports';

const AGES: [string, string][] = [['0-2', '#18a7a0'], ['3-5', '#0f5c8c'], ['6-10', '#c27c0e'], ['10+', '#b42318']];

export default function Pending() {
  const [f, setF] = useState({ hubId: '', minDays: '0' });
  const query = qs(f);
  const r = useApi<any>(`/reports/pending?${query}`);
  const hubs = useApi<any[]>('/hubs');
  const act = useAction();
  const d = r.data;
  return (
    <Shell title="Pending AWBs">
      <h1>Reports</h1>
      <ReportTabs />
      <div className="panel row">
        <label>Hub<select value={f.hubId} onChange={(e) => setF({ ...f, hubId: e.target.value })}><option value="">All</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code} · {h.name}</option>)}</select></label>
        <label>Booked at least<select value={f.minDays} onChange={(e) => setF({ ...f, minDays: e.target.value })}>{['0', '1', '3', '5', '7', '10', '15', '30'].map((n) => <option key={n} value={n}>{n === '0' ? 'any time' : `${n} days ago`}</option>)}</select></label>
        <span className="muted">Not yet delivered, returned or cancelled.</span>
        <div className="spacer" />
        {can('reports:export') && <button onClick={() => act.run(() => openFile(`/reports/pending.csv?${query}`, 'pending-awbs.csv'))}>Export CSV</button>}
      </div>
      <ErrorBox error={r.error || act.error} />
      {d && (
        <>
          <div className="tiles">
            <div className="panel tile" style={{ ['--c' as any]: '#5b6b7d' }}><div className="muted">Total pending</div><div className="stat">{d.total}</div></div>
            {AGES.map(([k, c]) => <div key={k} className="panel tile" style={{ ['--c' as any]: c }}><div className="muted">{k} days old</div><div className="stat">{d.byAge[k]}</div></div>)}
            {Object.entries(d.byStatus).map(([s, n]) => <div key={s} className={`panel tile ${s}`}><div className="muted">{s.replace(/_/g, ' ')}</div><div className="stat">{n as number}</div></div>)}
          </div>
          <div className="panel">
            <table>
              <thead><tr><th>Booked</th><th className="r">Age</th><th>AWB</th><th>Customer</th><th>Service</th><th>Hub</th><th>Destination</th><th>Status</th><th>Last update</th></tr></thead>
              <tbody>
                {d.rows.map((s: any) => (
                  <tr key={s.id}>
                    <td>{fmt.date(s.bookingDate)}</td><td className={`r ${s.ageDays > 10 ? 'neg' : ''}`}>{s.ageDays}d</td><td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td>
                    <td>{s.customer.code} · {s.customer.name}</td><td>{s.service.code}</td><td>{s.hub?.code}</td><td>{[s.destCity, s.destCountry].filter(Boolean).join(', ')}</td>
                    <td><Badge value={s.status} /></td><td>{s.lastEvent ? <>{s.lastEvent.description}<div className="muted" style={{ fontSize: 12 }}>{fmt.dateTime(s.lastEvent.eventAt)}</div></> : '–'}</td>
                  </tr>
                ))}
                {!d.rows.length && <tr><td colSpan={9} className="muted">Nothing pending.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Shell>
  );
}
