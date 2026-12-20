'use client';

import Link from 'next/link';
import { useState } from 'react';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { can, fmt, openFile } from '@/lib/api';
import { istToday, monthStart, qs } from '@/lib/reports';

export default function Register() {
  const [f, setF] = useState({ from: monthStart(), to: istToday(), customerId: '', serviceId: '', status: '' });
  const query = qs(f);
  const r = useApi<any>(`/reports/awb-register?${query}`);
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const services = useApi<any[]>('/services');
  const act = useAction();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const d = r.data;
  return (
    <Shell title="AWB register">
      <h1>Reports</h1>
      <ReportTabs />
      <div className="panel row">
        <label>From<input type="date" value={f.from} onChange={set('from')} /></label>
        <label>To<input type="date" value={f.to} onChange={set('to')} /></label>
        <label>Customer<select value={f.customerId} onChange={set('customerId')}><option value="">All</option>{customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <label>Service<select value={f.serviceId} onChange={set('serviceId')}><option value="">All</option>{services.data?.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}</select></label>
        <label>Status<select value={f.status} onChange={set('status')}><option value="">All</option>{['BOOKED', 'PICKED_UP', 'IN_SCANNED', 'BAGGED', 'MANIFESTED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'RTO', 'ON_HOLD', 'CANCELLED'].map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}</select></label>
        <div className="spacer" />
        {can('reports:export') && <button onClick={() => act.run(() => openFile(`/reports/awb-register.csv?${query}`, `awb-register-${f.from}-${f.to}.csv`))}>Export CSV</button>}
      </div>
      <ErrorBox error={r.error || act.error} />
      {d && (
        <div className="panel">
          <p className="muted" style={{ marginTop: 0 }}>{d.total} AWBs{d.truncated ? `, showing the first ${d.rows.length}. Export CSV for all.` : ''}</p>
          <table>
            <thead><tr><th>Date</th><th>AWB</th><th>Customer</th><th>Service</th><th>Consignee</th><th>Dest.</th><th className="r">Pcs</th><th className="r">Chg kg</th><th className="r">Sale</th>{d.showCost && <><th className="r">Purchase</th><th className="r">Profit</th></>}<th>Status</th><th>Invoice</th></tr></thead>
            <tbody>
              {d.rows.map((s: any) => {
                const profit = s.purchaseAmount == null ? null : Number(s.taxableAmount) - Number(s.purchaseAmount);
                return (
                  <tr key={s.id}>
                    <td>{fmt.date(s.bookingDate)}</td><td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td><td>{s.customer.code}</td><td>{s.service.code}</td>
                    <td>{s.consigneeName}</td><td>{s.destCountry}</td><td className="r">{s.pieces}</td><td className="r">{Number(s.chargeableWeight)}</td><td className="r">{fmt.money(s.taxableAmount)}</td>
                    {d.showCost && <><td className="r">{s.purchaseAmount == null ? '–' : fmt.money(s.purchaseAmount)}</td><td className={`r ${profit !== null && profit < 0 ? 'neg' : ''}`}>{profit === null ? '–' : fmt.money(profit)}</td></>}
                    <td><Badge value={s.status} /></td><td>{s.invoice?.invoiceNo}</td>
                  </tr>
                );
              })}
              {!d.rows.length && <tr><td colSpan={13} className="muted">No AWBs in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
