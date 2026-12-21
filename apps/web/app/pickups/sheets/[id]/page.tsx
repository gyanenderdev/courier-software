'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function PickupSheet() {
  const { id } = useParams<{ id: string }>();
  const { data: s, error, setData, reload } = useApi<any>(`/pickup-sheets/${id}`);
  const [awbs, setAwbs] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<Record<string, Record<string, string>>>({});
  const ROW = [['dockets', 'Dockets'], ['awbsReceived', "AWBs rec'd"], ['pcsReceived', "PCS rec'd"], ['volWeight', 'Vol wt'], ['amount', 'Amount']] as const;
  const rowVal = (p: any, k: string) => rows[p.id]?.[k] ?? (p[k] != null ? String(Number(p[k])) : '');
  const saveRow = (p: any) => act.run(async () => {
    const body = Object.fromEntries(ROW.map(([k]) => [k, rowVal(p, k) === '' ? null : Number(rowVal(p, k))]));
    setData(await api(`/pickup-sheets/${s.id}/rows/${p.id}`, { method: 'PATCH', body }));
    setRows((r) => { const n = { ...r }; delete n[p.id]; return n; });
  });
  const act = useAction();
  if (!s) return <Shell><ErrorBox error={error} /></Shell>;

  const picked = (p: any) => act.run(async () => {
    await api(`/pickups/${p.id}/result`, { body: { status: 'PICKED', awbNos: (awbs[p.id] ?? '').split(/[\s,]+/).filter(Boolean) } });
    await reload();
  });
  const failed = (p: any) => {
    const reason = window.prompt('Why could the pickup not be done?');
    if (reason) void act.run(async () => { await api(`/pickups/${p.id}/result`, { body: { status: 'FAILED', reason } }); await reload(); });
  };

  return (
    <Shell title={s.sheetNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Pickup sheet {s.sheetNo}</h1>
        <span className="muted">{fmt.date(s.date)} · {s.hub.name} · {s.assignedTo.name} {s.assignedTo.phone ?? ''}{s.routeName && ` · Route ${s.routeName}`}{s.routeCode && ` (${s.routeCode})`}{s.vehicleNo && ` · Vehicle ${s.vehicleNo}`}{s.vehicleDetail && ` ${s.vehicleDetail}`}{s.driverName && ` · Driver ${s.driverName}`}{s.controller && ` · Controller ${s.controller.name}`}</span>
        <div className="spacer" />
        <button onClick={() => window.print()}>Print</button>
        {!s.closed && can('pickup:update') && <button className="primary" disabled={act.busy} onClick={() => act.run(async () => setData(await api(`/pickup-sheets/${s.id}/close`, { method: 'POST' })))}>Close sheet</button>}
      </div>
      <ErrorBox error={act.error} />
      <div className="panel">
        <table>
          <thead><tr><th>Pickup</th><th>Customer</th><th>Contact</th><th>Address</th><th className="r">Pcs</th><th className="r">Wt</th>{ROW.map(([k, l]) => <th key={k} className="r">{l}</th>)}<th>Remarks</th><th>Status</th><th>Result</th></tr></thead>
          <tbody>
            {s.pickups.map((p: any) => (
              <tr key={p.id}>
                <td>{p.pickupNo}{p.priority && <div className="badge ON_HOLD">Priority</div>}</td>
                <td>{p.customer.name}</td><td>{p.contactName}<br /><a href={`tel:${p.phone}`}>{p.phone}</a></td>
                <td>{p.address.line1}{p.address.line2 ? `, ${p.address.line2}` : ''}, {p.address.city} {p.address.pincode ?? ''}</td>
                <td className="r">{p.pieces}</td><td className="r">{p.weight != null ? Number(p.weight) : ''}</td>
                {ROW.map(([k]) => (
                  <td key={k} className="r">
                    {!s.closed && can('pickup:update')
                      ? <input type="number" min="0" step="any" value={rowVal(p, k)} onChange={(e) => setRows({ ...rows, [p.id]: { ...rows[p.id], [k]: e.target.value } })} onBlur={() => rows[p.id] && void saveRow(p)} style={{ width: 64 }} />
                      : rowVal(p, k)}
                  </td>
                ))}
                <td>{p.remarks}</td>
                <td><Badge value={p.status} />{p.statusReason && <div className="muted">{p.statusReason}</div>}</td>
                <td>
                  {p.status === 'ASSIGNED' && can('pickup:update') && (
                    <div className="row" style={{ gap: 6 }}>
                      <input placeholder="AWB nos (optional)" value={awbs[p.id] ?? ''} onChange={(e) => setAwbs({ ...awbs, [p.id]: e.target.value.toUpperCase() })} style={{ width: 160 }} />
                      <button className="primary" disabled={act.busy} onClick={() => picked(p)}>Picked</button>
                      <button className="danger" disabled={act.busy} onClick={() => failed(p)}>Failed</button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
