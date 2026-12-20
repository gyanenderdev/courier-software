'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useApi } from '@/components/ui';
import { can, fmt } from '@/lib/api';

const STATUS = ['', 'BOOKED', 'PICKED_UP', 'IN_SCANNED', 'BAGGED', 'MANIFESTED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'ON_HOLD', 'RTO', 'CANCELLED'];

function List() {
  const router = useRouter();
  const sp = useSearchParams();
  const [f, setF] = useState({ q: sp.get('q') ?? '', status: sp.get('status') ?? '', customerId: sp.get('customerId') ?? '', from: sp.get('from') ?? '', to: sp.get('to') ?? '', onHold: sp.get('onHold') ?? '' });
  const page = Number(sp.get('page') ?? 1);
  const qs = new URLSearchParams(Object.entries({ ...Object.fromEntries(sp.entries()), pageSize: '50' }).filter(([, v]) => v)).toString();
  const { data, error, loading } = useApi<{ items: any[]; total: number; pageSize: number }>(`/shipments?${qs}`);
  const customers = useApi<{ items: any[] }>(`/customers?pageSize=500`);
  const showVendor = can('awb.vendor:view');

  function apply(e?: FormEvent, p = 1) {
    e?.preventDefault();
    const next = new URLSearchParams(Object.entries({ ...f, page: String(p) }).filter(([, v]) => v && v !== '1'));
    router.push(`/shipments?${next}`);
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>All AWBs</h1>
        <div className="spacer" />
        {can('awb:create') && <Link href="/shipments/new"><button className="primary">New booking</button></Link>}
      </div>
      <form className="panel row" onSubmit={apply}>
        <label>Search<input placeholder="AWB / forwarding / reference" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></label>
        <label>Customer
          <select value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value })}>
            <option value="">All</option>
            {customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>
        </label>
        <label>Status<select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{STATUS.map((s) => <option key={s} value={s}>{s || 'All'}</option>)}</select></label>
        <label>From<input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label>To<input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        <label>Hold<select value={f.onHold} onChange={(e) => setF({ ...f, onHold: e.target.value })}><option value="">All</option><option value="true">On hold only</option><option value="false">Not on hold</option></select></label>
        <button className="primary">Filter</button>
      </form>
      <ErrorBox error={error} />
      <div className="panel">
        <div className="muted" style={{ marginBottom: 8 }}>{loading ? 'Loading…' : `${data?.total ?? 0} shipments`}</div>
        <table>
          <thead>
            <tr><th>AWB</th><th>Date</th><th>Customer</th><th>Service</th>{showVendor && <th>Forwarding no.</th>}<th>Consignee</th><th>Dest.</th><th className="r">Pcs</th><th className="r">Chg Wt</th><th className="r">Amount</th><th>Invoice</th><th>Status</th></tr>
          </thead>
          <tbody>
            {data?.items.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td>
                <td>{fmt.date(s.bookingDate)}</td>
                <td>{s.customer.code}</td>
                <td>{s.service.code}</td>
                {showVendor && <td>{s.forwardingNo ?? ''}</td>}
                <td>{s.consignee?.name}</td>
                <td>{s.destCountry}</td>
                <td className="r">{s.pieces}</td>
                <td className="r">{Number(s.chargeableWeight)}</td>
                <td className="r">{fmt.money(s.taxableAmount)}</td>
                <td>{s.invoice?.invoiceNo ?? ''}</td>
                <td><Badge value={s.status} />{s.onHold && <span className="tag-hold" title={s.holdReason}>HOLD</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && data.total > data.pageSize && (
          <div className="row" style={{ marginTop: 12 }}>
            <button disabled={page <= 1} onClick={() => apply(undefined, page - 1)}>Previous</button>
            <span className="muted">Page {page} of {Math.ceil(data.total / data.pageSize)}</span>
            <button disabled={page * data.pageSize >= data.total} onClick={() => apply(undefined, page + 1)}>Next</button>
          </div>
        )}
      </div>
    </>
  );
}

export default function ShipmentsPage() {
  return (
    <Shell title="All AWBs">
      <Suspense><List /></Suspense>
    </Shell>
  );
}
