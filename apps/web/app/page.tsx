'use client';

import Link from 'next/link';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useApi } from '@/components/ui';
import { fmt } from '@/lib/api';

const STATUSES = ['BOOKED', 'IN_SCANNED', 'BAGGED', 'MANIFESTED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD', 'DELIVERED'];

function Count({ status }: { status: string }) {
  const { data } = useApi<{ total: number }>(`/shipments?status=${status}&pageSize=1`);
  return (
    <Link href={`/shipments?status=${status}`} className={`panel tile ${status}`} style={{ display: 'block', margin: 0 }}>
      <div className="muted">{status.replace(/_/g, ' ')}</div>
      <div className="stat">{data?.total ?? '–'}</div>
    </Link>
  );
}

export default function Dashboard() {
  const today = new Date().toISOString().slice(0, 10);
  const recent = useApi<{ items: any[]; total: number }>(`/shipments?pageSize=10`);
  const todays = useApi<{ total: number }>(`/shipments?from=${today}&to=${today}&pageSize=1`);
  return (
    <Shell title="Dashboard">
      <h1>Dashboard</h1>
      <div className="grid4" style={{ marginBottom: 16 }}>
        <div className="panel tile TODAY" style={{ margin: 0 }}>
          <div className="muted">Booked today</div>
          <div className="stat">{todays.data?.total ?? '–'}</div>
        </div>
        {STATUSES.slice(0, 3).map((s) => <Count key={s} status={s} />)}
      </div>
      <div className="grid4" style={{ marginBottom: 16 }}>
        {STATUSES.slice(3).map((s) => <Count key={s} status={s} />)}
      </div>
      <div className="panel">
        <h2>Latest bookings</h2>
        <ErrorBox error={recent.error} />
        <table>
          <thead><tr><th>AWB</th><th>Date</th><th>Customer</th><th>Service</th><th>Destination</th><th className="r">Chg Wt</th><th>Status</th></tr></thead>
          <tbody>
            {recent.data?.items.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td>
                <td>{fmt.date(s.bookingDate)}</td>
                <td>{s.customer.name}</td>
                <td>{s.service.code}</td>
                <td>{s.destCity} {s.destCountry}</td>
                <td className="r">{fmt.kg(s.chargeableWeight)}</td>
                <td><Badge value={s.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
