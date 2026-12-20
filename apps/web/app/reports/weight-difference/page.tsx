'use client';

import Link from 'next/link';
import { useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

/** AWBs where the vendor charged a different weight than we did. */
export default function WeightDifference() {
  const [f, setF] = useState({ from: monthStart(), to: istToday(), minDiff: '0.01' });
  const query = qs(f);
  const r = useApi<{ rows: any[]; total: any }>(`/reports/weight-difference?${query}`);
  const act = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const rows = r.data?.rows ?? [];
  const t = r.data?.total;

  return (
    <Shell title="Weight difference">
      <h1>Reports</h1>
      <ReportTabs />
      <div className="panel row">
        <label>From<input type="date" value={f.from} onChange={set('from')} /></label>
        <label>To<input type="date" value={f.to} onChange={set('to')} /></label>
        <label>Min. difference (kg)<input type="number" min={0} step="0.01" value={f.minDiff} onChange={set('minDiff')} style={{ width: 90 }} /></label>
        <div className="spacer" />
        {can('reports:export') && <button onClick={() => act.run(() => openFile(`/reports/weight-difference.csv?${query}`, `weight-difference-${f.from}-${f.to}.csv`))}>Export CSV</button>}
      </div>
      <ErrorBox error={r.error || act.error} />
      {t && (
        <div className="grid4" style={{ marginBottom: 16 }}>
          <div className="panel kpi"><span className="muted">AWBs</span><b>{t.awbs}</b></div>
          <div className="panel kpi"><span className="muted">Vendor heavier</span><b className={t.heavier ? 'neg' : ''}>{t.heavier}</b></div>
          <div className="panel kpi"><span className="muted">Vendor lighter</span><b>{t.lighter}</b></div>
          <div className="panel kpi"><span className="muted">Extra kg billed</span><b>{Number(t.extraKg)} kg</b></div>
        </div>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>AWB</th><th>Date</th><th>Customer</th><th>Service</th><th>Vendor</th><th>Dest</th><th className="r">Our chg wt</th><th className="r">Scale wt</th><th className="r">Vendor wt</th><th className="r">Difference</th><th>Vendor bill</th><th>Invoiced</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id}>
                <td><Link href={`/shipments/${x.awbNo}`}>{x.awbNo}</Link></td>
                <td>{fmt.date(x.bookingDate)}</td><td>{x.customer}</td><td>{x.service}</td><td>{x.vendor}</td><td>{x.dest}</td>
                <td className="r">{Number(x.ourWeight)}</td><td className="r">{x.scaleWeight ? Number(x.scaleWeight) : '–'}</td><td className="r">{Number(x.vendorWeight)}</td>
                <td className={`r ${Number(x.diff) > 0 ? 'neg' : ''}`}>{Number(x.diff) > 0 ? '+' : ''}{Number(x.diff)} kg</td>
                <td>{x.billNo ?? '–'}</td><td>{x.invoiced ? 'Yes' : 'No'}</td>
              </tr>
            ))}
            {!rows.length && !r.loading && <tr><td colSpan={12} className="muted">No weight difference in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
