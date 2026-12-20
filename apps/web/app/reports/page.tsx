'use client';

import { useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

const GROUPS: [string, string][] = [['day', 'Day'], ['month', 'Month'], ['customer', 'Customer'], ['service', 'Service'], ['vendor', 'Vendor'], ['destination', 'Destination country'], ['hub', 'Hub'], ['status', 'Status']];

export default function Mis() {
  const [f, setF] = useState({ from: monthStart(), to: istToday(), groupBy: 'day', customerId: '', serviceId: '', invoiced: '' });
  const query = qs(f);
  const r = useApi<any>(`/reports/mis?${query}`);
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const services = useApi<any[]>('/services');
  const act = useAction();
  const d = r.data;
  const max = d ? Math.max(1, ...d.rows.map((x: any) => Number(x.sale))) : 1;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <Shell title="MIS">
      <h1>Reports</h1>
      <ReportTabs />
      <div className="panel row">
        <label>From<input type="date" value={f.from} onChange={set('from')} /></label>
        <label>To<input type="date" value={f.to} onChange={set('to')} /></label>
        <label>Group by<select value={f.groupBy} onChange={set('groupBy')}>{GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Customer<select value={f.customerId} onChange={set('customerId')}><option value="">All</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <label>Service<select value={f.serviceId} onChange={set('serviceId')}><option value="">All</option>{services.data?.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}</select></label>
        <label>Billing<select value={f.invoiced} onChange={set('invoiced')}><option value="">All</option><option value="false">Not invoiced</option><option value="true">Invoiced</option></select></label>
        <div className="spacer" />
        {can('reports:export') && <button onClick={() => act.run(() => openFile(`/reports/mis.csv?${query}`, `mis-${f.groupBy}-${f.from}-${f.to}.csv`))}>Export CSV</button>}
      </div>
      <ErrorBox error={r.error || act.error} />
      {d && (
        <>
          <div className={d.showCost ? 'grid4' : 'grid3'} style={{ marginBottom: 16 }}>
            <div className="panel kpi"><span className="muted">AWBs</span><b>{d.total.awbs}</b></div>
            <div className="panel kpi"><span className="muted">Chargeable weight</span><b>{Number(d.total.chargeableWeight).toLocaleString('en-IN')} kg</b></div>
            <div className="panel kpi"><span className="muted">Sale (excl. GST)</span><b>₹ {fmt.money(d.total.sale)}</b></div>
            {d.showCost && <div className="panel kpi"><span className="muted">Profit · margin</span><b className={Number(d.total.profit) < 0 ? 'neg' : ''}>₹ {fmt.money(d.total.profit)} · {d.total.marginPct}%</b></div>}
          </div>
          <div className="panel">
            <table>
              <thead>
                <tr>
                  <th>{GROUPS.find(([v]) => v === d.groupBy)?.[1]}</th><th className="r">AWBs</th><th className="r">Pieces</th><th className="r">Actual kg</th><th className="r">Chargeable kg</th><th className="r" style={{ width: 200 }}>Sale (excl. GST)</th>
                  {d.showCost && <><th className="r">Purchase</th><th className="r">Profit</th><th className="r">Margin</th></>}
                </tr>
              </thead>
              <tbody>
                {d.rows.map((x: any) => (
                  <tr key={x.key}>
                    <td>{d.groupBy === 'day' ? fmt.date(x.key) : x.label}</td>
                    <td className="r">{x.awbs}</td><td className="r">{x.pieces}</td><td className="r">{Number(x.actualWeight)}</td><td className="r">{Number(x.chargeableWeight)}</td>
                    <td className="r">{fmt.money(x.sale)}<div className="bar" style={{ width: `${(Number(x.sale) / max) * 100}%`, marginLeft: 'auto' }} /></td>
                    {d.showCost && <><td className="r">{fmt.money(x.purchase)}{x.noCost ? <span className="muted" title="AWBs without purchase cost"> ({x.noCost} no cost)</span> : null}</td><td className={`r ${Number(x.profit) < 0 ? 'neg' : ''}`}>{fmt.money(x.profit)}</td><td className="r">{x.marginPct}%</td></>}
                  </tr>
                ))}
                {!d.rows.length && <tr><td colSpan={9} className="muted">No AWBs in this period.</td></tr>}
                {d.rows.length > 1 && (
                  <tr className="total">
                    <td>Total</td><td className="r">{d.total.awbs}</td><td className="r">{d.total.pieces}</td><td className="r">{Number(d.total.actualWeight)}</td><td className="r">{Number(d.total.chargeableWeight)}</td><td className="r">{fmt.money(d.total.sale)}</td>
                    {d.showCost && <><td className="r">{fmt.money(d.total.purchase)}</td><td className="r">{fmt.money(d.total.profit)}</td><td className="r">{d.total.marginPct}%</td></>}
                  </tr>
                )}
              </tbody>
            </table>
            {d.showCost && d.total.noCost > 0 && <p className="muted" style={{ marginBottom: 0 }}>{d.total.noCost} AWBs have no purchase cost yet, so their profit shows the full sale.</p>}
          </div>
        </>
      )}
    </Shell>
  );
}
