'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import PortalShell from '@/components/PortalShell';
import { Badge, ErrorBox, useApi } from '@/components/ui';
import { fmt } from '@/lib/api';

const STATUSES = ['BOOKED', 'PICKED_UP', 'IN_SCANNED', 'BAGGED', 'MANIFESTED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'RTO', 'ON_HOLD', 'CANCELLED'];

function List() {
  const sp = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '50', ...(q ? { q } : {}), ...(status ? { status } : {}) });
  const list = useApi<{ items: any[]; total: number; pageSize: number }>(`/portal/shipments?${qs}`);
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>My shipments</h1>
        <input placeholder="AWB, reference or consignee" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} style={{ width: 260 }} />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </select>
        <div className="spacer" />
        <Link href="/portal/book" className="btn primary">Book a shipment</Link>
      </div>
      <ErrorBox error={list.error} />
      <div className="panel">
        <table>
          <thead><tr><th>AWB</th><th>Date</th><th>Reference</th><th>Consignee</th><th>Destination</th><th>Service</th><th className="r">Pcs</th><th className="r">Chg Wt</th><th className="r">Amount</th><th>Status</th></tr></thead>
          <tbody>
            {list.data?.items.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/portal/shipments/${s.awbNo}`}>{s.awbNo}</Link></td><td>{fmt.date(s.bookingDate)}</td><td>{s.referenceNo}</td>
                <td>{s.consignee?.name}</td><td>{s.destCity}, {s.destCountry}</td><td>{s.service?.name}</td>
                <td className="r">{s.pieces}</td><td className="r">{Number(s.chargeableWeight)}</td><td className="r">{s.taxableAmount == null ? '' : fmt.money(s.taxableAmount)}</td><td><Badge value={s.status} /></td>
              </tr>
            ))}
            {list.data && !list.data.items.length && <tr><td colSpan={10} className="muted">No shipments found.</td></tr>}
          </tbody>
        </table>
        {pages > 1 && (
          <div className="row" style={{ marginTop: 10 }}>
            <span className="muted">{list.data?.total} shipments</span><div className="spacer" />
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page} of {pages}</span>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        )}
      </div>
    </>
  );
}

export default function PortalShipments() {
  return <PortalShell title="My shipments"><Suspense><List /></Suspense></PortalShell>;
}
