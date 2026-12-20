'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useRef, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

export default function TransferPage() {
  const { id } = useParams<{ id: string }>();
  const { data: t, error, setData } = useApi<any>(`/transfers/${id}`);
  const [awbNo, setAwbNo] = useState('');
  const act = useAction();
  const ref = useRef<HTMLInputElement>(null);
  if (!t) return <Shell><ErrorBox error={error} /></Shell>;

  const edit = can('transfer:update');
  const mode = t.status === 'OPEN' ? 'scan' : t.status === 'DISPATCHED' ? 'receive' : null;
  const call = (path: string, body: unknown = {}) => act.run(async () => setData(await api(`/transfers/${t.id}${path}`, { body })));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await call(`/${mode}`, { awbNo: awbNo.trim() });
    setAwbNo('');
    ref.current?.focus();
  };
  const received = t.items.filter((i: any) => i.receivedAt).length;

  return (
    <Shell title={t.transferNo}>
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Transfer {t.transferNo}</h1>
        <Badge value={t.status} />
        <span className="muted">{t.fromHub.name} → {t.toHub.name} {t.vehicleNo ? `· ${t.vehicleNo}` : ''} {t.driverName ? `· ${t.driverName}` : ''}</span>
        <div className="spacer" />
        <button onClick={() => window.print()}>Print</button>
        {t.status === 'OPEN' && edit && <button className="primary" disabled={act.busy || !t.items.length} onClick={() => call('/dispatch')}>Dispatch</button>}
        {t.status === 'DISPATCHED' && edit && received < t.items.length && <button disabled={act.busy} onClick={() => { if (window.confirm(`Close with ${t.items.length - received} AWB(s) short?`)) void call('/close-short'); }}>Close with shortage</button>}
      </div>
      <ErrorBox error={act.error} />
      {mode && edit && (
        <form className="panel row scan" onSubmit={submit}>
          <label>{mode === 'scan' ? 'Scan AWB to load' : `Scan AWB to receive at ${t.toHub.code}`}<input ref={ref} autoFocus value={awbNo} onChange={(e) => setAwbNo(e.target.value.toUpperCase())} required /></label>
          <button className="primary" disabled={act.busy}>{mode === 'scan' ? 'Add' : 'Receive'}</button>
        </form>
      )}
      {t.remarks && <div className="notice">{t.remarks}</div>}
      <div className="panel">
        <h2>{t.items.length} AWBs {t.status !== 'OPEN' && `· ${received} received`}</h2>
        <table>
          <thead><tr><th>AWB</th><th>Dest.</th><th className="r">Pcs</th><th className="r">Weight</th><th>Status</th><th>Received</th><th></th></tr></thead>
          <tbody>
            {t.items.map((i: any) => (
              <tr key={i.id}>
                <td><Link href={`/shipments/${i.shipment.awbNo}`}>{i.shipment.awbNo}</Link></td><td>{i.shipment.destCountry}</td>
                <td className="r">{i.shipment.pieces}</td><td className="r">{Number(i.shipment.actualWeight)}</td><td><Badge value={i.shipment.status} /></td>
                <td>{i.receivedAt ? fmt.dateTime(i.receivedAt) : t.status === 'RECEIVED' ? <span style={{ color: 'var(--bad)' }}>Short</span> : ''}</td>
                <td>{t.status === 'OPEN' && edit && <button className="link" onClick={() => call('/remove', { awbNo: i.shipment.awbNo })}>Remove</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
