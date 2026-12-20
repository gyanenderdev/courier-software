'use client';

import Link from 'next/link';
import { Badge, useApi } from '@/components/ui';
import { fmt } from '@/lib/api';
import { CHANNEL_LABEL, RECIPIENT_LABEL } from '@/lib/alerts';

/** Alerts sent for one AWB (shown on the AWB page). */
export default function ShipmentAlerts({ shipmentId }: { shipmentId: string }) {
  const { data } = useApi<{ items: any[] }>(`/notifications?shipmentId=${shipmentId}&pageSize=50`);
  if (!data?.items.length) return null;
  return (
    <div className="panel">
      <div className="row" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Alerts sent</h2><div className="spacer" /><Link href="/alerts">Alert log</Link></div>
      <table>
        <thead><tr><th>When</th><th>Alert</th><th>Channel</th><th>To</th><th>Result</th></tr></thead>
        <tbody>
          {data.items.map((n) => (
            <tr key={n.id}>
              <td>{fmt.dateTime(n.createdAt)}</td><td>{n.event.replace(/_/g, ' ').toLowerCase()}</td><td>{CHANNEL_LABEL[n.channel]} · {RECIPIENT_LABEL[n.recipient]}</td><td>{n.to}</td>
              <td><Badge value={n.status} />{n.error && <span className="muted" style={{ fontSize: 12 }}> {n.error}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
