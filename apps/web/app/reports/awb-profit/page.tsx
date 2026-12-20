'use client';

import Link from 'next/link';
import { useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

const FROM: Record<string, string> = { BILL: 'Vendor bill', IMPORT: 'Import', MANUAL: 'Manual', RATE: 'Rate card', NONE: 'No cost' };

/** Profit of every AWB: sale (taxable) minus the actual vendor cost, or the rate card cost when the vendor has not billed yet. */
export default function AwbProfit() {
  const [f, setF] = useState({ from: monthStart(), to: istToday(), lossOnly: '' });
  const query = qs(f);
  const r = useApi<{ rows: any[]; total: any }>(`/reports/awb-profit?${query}`);
  const act = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const rows = r.data?.rows ?? [];
  const t = r.data?.total;

  return (
    <Shell title="AWB-wise profit">
      <h1>Reports</h1>
      <ReportTabs />
      <div className="panel row">
        <label>From<input type="date" value={f.from} onChange={set('from')} /></label>
        <label>To<input type="date" value={f.to} onChange={set('to')} /></label>
        <label>Show<select value={f.lossOnly} onChange={set('lossOnly')}><option value="">All AWBs</option><option value="true">Loss only</option></select></label>
        <div className="spacer" />
        {can('reports:export') && <button onClick={() => act.run(() => openFile(`/reports/awb-profit.csv?${query}`, `awb-profit-${f.from}-${f.to}.csv`))}>Export CSV</button>}
      </div>
      <ErrorBox error={r.error || act.error} />
      {t && (
        <div className="grid3" style={{ marginBottom: 16 }}>
          <div className="panel kpi"><span className="muted">AWBs</span><b>{t.awbs}</b></div>
          <div className="panel kpi"><span className="muted">Sale</span><b>₹ {fmt.money(t.sale)}</b></div>
          <div className="panel kpi"><span className="muted">Cost</span><b>₹ {fmt.money(t.cost)}</b></div>
          <div className="panel kpi"><span className="muted">Profit</span><b className={Number(t.profit) < 0 ? 'neg' : ''}>₹ {fmt.money(t.profit)} ({t.marginPct}%)</b></div>
          <div className="panel kpi"><span className="muted">Loss AWBs</span><b className={t.loss ? 'neg' : ''}>{t.loss}</b></div>
          <div className="panel kpi"><span className="muted">Actual cost known</span><b>{t.actual} / {t.awbs}</b></div>
        </div>
      )}
      <div className="panel">
        <table>
          <thead><tr><th>AWB</th><th>Date</th><th>Customer</th><th>Service</th><th>Vendor</th><th>Dest</th><th className="r">Chg wt</th><th className="r">Vendor wt</th><th className="r">Sale</th><th className="r">Cost</th><th>Cost from</th><th className="r">Profit</th><th className="r">%</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id}>
                <td><Link href={`/shipments/${x.awbNo}`}>{x.awbNo}</Link></td>
                <td>{fmt.date(x.bookingDate)}</td><td>{x.customer}</td><td>{x.service}</td><td>{x.vendor}</td><td>{x.dest}</td>
                <td className="r">{Number(x.weight)}</td><td className="r">{x.vendorWeight ? Number(x.vendorWeight) : '–'}</td>
                <td className="r">{fmt.money(x.sale)}</td><td className="r">{x.cost ? fmt.money(x.cost) : '–'}</td><td>{FROM[x.costFrom] ?? x.costFrom}</td>
                <td className={`r ${Number(x.profit) < 0 ? 'neg' : ''}`}>{x.profit !== null ? fmt.money(x.profit) : '–'}</td><td className="r">{x.marginPct ?? '–'}</td>
              </tr>
            ))}
            {!rows.length && !r.loading && <tr><td colSpan={13} className="muted">No AWBs in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
