'use client';

import Link from 'next/link';
import { useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

const TYPES: [string, string][] = [
  ['', 'All'], ['shipment', 'AWB'], ['invoice', 'Invoice'], ['receipt', 'Receipt'], ['note', 'Credit/Debit note'], ['pickup', 'Pickup'],
  ['purchase_bill', 'Purchase bill'], ['vendor_payment', 'Vendor payment'], ['bag', 'Bag'], ['manifest', 'Manifest'],
];
const LINK: Record<string, string> = { shipment: '/shipments/', invoice: '/invoices/' };

export default function Deleted() {
  const [f, setF] = useState({ from: monthStart(), to: istToday(), entity: '' });
  const query = qs(f);
  const r = useApi<{ rows: any[] }>(`/reports/deleted-records?${query}`);
  const act = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const rows = r.data?.rows ?? [];

  return (
    <Shell title="Cancelled / deleted">
      <h1>Reports</h1>
      <ReportTabs />
      <div className="panel row">
        <label>From<input type="date" value={f.from} onChange={set('from')} /></label>
        <label>To<input type="date" value={f.to} onChange={set('to')} /></label>
        <label>Type<select value={f.entity} onChange={set('entity')}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <div className="spacer" />
        {can('reports:export') && <button onClick={() => act.run(() => openFile(`/reports/deleted-records.csv?${query}`, `cancelled-${f.from}-${f.to}.csv`))}>Export CSV</button>}
      </div>
      <ErrorBox error={r.error || act.error} />
      <div className="panel">
        <div className="muted" style={{ marginBottom: 8 }}>{r.loading ? 'Loading…' : `${rows.length} ${rows.length === 1 ? "record" : "records"} cancelled, deleted or taken out`}</div>
        <table>
          <thead><tr><th>When</th><th>Type</th><th>Number</th><th>Customer</th><th>What</th><th>Reason</th><th>By</th></tr></thead>
          <tbody>
            {rows.map((x, i) => (
              <tr key={i}>
                <td>{fmt.dateTime(x.at)}</td>
                <td>{x.type}</td>
                <td>{LINK[x.entity] && x.number ? <Link href={`${LINK[x.entity]}${encodeURIComponent(x.entity === 'shipment' ? x.number : x.entityId)}`}>{x.number}</Link> : x.number || '–'}</td>
                <td>{x.customer || '–'}</td>
                <td>{x.action}</td>
                <td>{x.reason || <span className="muted">–</span>}</td>
                <td>{x.by || '–'}</td>
              </tr>
            ))}
            {!rows.length && !r.loading && <tr><td colSpan={7} className="muted">Nothing cancelled in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
