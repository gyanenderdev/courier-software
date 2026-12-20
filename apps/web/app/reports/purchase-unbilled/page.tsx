'use client';

import Link from 'next/link';
import { useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

/** AWBs the vendor has not billed us for yet, by vendor. */
export default function PurchaseUnbilled() {
  const [f, setF] = useState({ from: monthStart(), to: istToday(), vendorId: '' });
  const query = qs(f);
  const r = useApi<{ vendors: any[]; rows: any[]; total: any }>(`/reports/purchase-unbilled?${query}`);
  const act = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const rows = (r.data?.rows ?? []).filter((x) => !f.vendorId || x.vendorId === f.vendorId);

  return (
    <Shell title="Purchase unbilled">
      <h1>Reports</h1>
      <ReportTabs />
      <div className="panel row">
        <label>From<input type="date" value={f.from} onChange={set('from')} /></label>
        <label>To<input type="date" value={f.to} onChange={set('to')} /></label>
        <div className="spacer" />
        {can('reports:export') && <button onClick={() => act.run(() => openFile(`/reports/purchase-unbilled.csv?${query}`, `purchase-unbilled-${f.from}-${f.to}.csv`))}>Export CSV</button>}
      </div>
      <ErrorBox error={r.error || act.error} />
      <div className="panel">
        <h2>By vendor</h2>
        <table>
          <thead><tr><th>Vendor</th><th className="r">AWBs</th><th className="r">Weight</th><th className="r">Expected cost</th><th className="r">No cost</th><th>Oldest</th><th /></tr></thead>
          <tbody>
            {(r.data?.vendors ?? []).map((v) => (
              <tr key={v.vendorId}>
                <td>{v.vendor} · {v.name}</td><td className="r">{v.awbs}</td><td className="r">{Number(v.weight)} kg</td><td className="r">{fmt.money(v.expected)}</td>
                <td className="r">{v.noCost || '–'}</td><td>{fmt.date(v.oldest)}</td>
                <td><button className="link" onClick={() => setF({ ...f, vendorId: f.vendorId === v.vendorId ? '' : v.vendorId })}>{f.vendorId === v.vendorId ? 'Show all' : 'Show AWBs'}</button></td>
              </tr>
            ))}
            {r.data && <tr className="b"><td>Total</td><td className="r">{r.data.total.awbs}</td><td /><td className="r">{fmt.money(r.data.total.expected)}</td><td colSpan={3} /></tr>}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <h2>AWBs not billed by the vendor</h2>
        <table>
          <thead><tr><th>AWB</th><th>Forwarding no.</th><th>Date</th><th>Customer</th><th>Service</th><th>Vendor</th><th>Dest</th><th className="r">Chg wt</th><th className="r">Expected cost</th></tr></thead>
          <tbody>
            {rows.slice(0, 500).map((x) => (
              <tr key={x.id}>
                <td><Link href={`/shipments/${x.awbNo}`}>{x.awbNo}</Link></td><td>{x.forwardingNo ?? '–'}</td><td>{fmt.date(x.bookingDate)}</td>
                <td>{x.customer}</td><td>{x.service}</td><td>{x.vendor}</td><td>{x.dest}</td><td className="r">{Number(x.weight)}</td><td className="r">{x.expected ? fmt.money(x.expected) : '–'}</td>
              </tr>
            ))}
            {rows.length > 500 && <tr><td colSpan={9} className="muted">Showing 500 of {rows.length}. Export CSV for all.</td></tr>}
            {!rows.length && !r.loading && <tr><td colSpan={9} className="muted">Every AWB in this period is billed by its vendor.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
