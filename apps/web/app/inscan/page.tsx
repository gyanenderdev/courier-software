'use client';

import Link from 'next/link';
import { FormEvent, useRef, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useAction } from '@/components/ui';
import { api } from '@/lib/api';

export default function InScan() {
  const [awbNo, setAwbNo] = useState('');
  const [weight, setWeight] = useState('');
  const [done, setDone] = useState<any[]>([]);
  const act = useAction();
  const ref = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await act.run(() => api('/shipments/inscan', { body: { awbNo: awbNo.trim(), weight: weight ? Number(weight) : undefined } }));
    if (r) setDone([r, ...done]);
    setAwbNo('');
    setWeight('');
    ref.current?.focus();
  }

  return (
    <Shell title="In-scan">
      <h1>Hub in-scan</h1>
      <form className="panel row scan" onSubmit={submit}>
        <label>Scan / type AWB<input ref={ref} autoFocus value={awbNo} onChange={(e) => setAwbNo(e.target.value.toUpperCase())} required /></label>
        <label>Scale weight (kg, optional)<input type="number" step="0.01" min="0" value={weight} onChange={(e) => setWeight(e.target.value)} style={{ width: 160 }} /></label>
        <button className="primary" disabled={act.busy}>In-scan</button>
      </form>
      <p className="muted">If the scale weight is higher than booked, the AWB is re-rated automatically (until it is invoiced).</p>
      <ErrorBox error={act.error} />
      <div className="panel">
        <h2>Scanned this session ({done.length})</h2>
        <table>
          <thead><tr><th>AWB</th><th>Customer</th><th>Dest.</th><th className="r">Booked wt</th><th className="r">Scale wt</th><th className="r">Chg wt</th><th>Status</th></tr></thead>
          <tbody>
            {done.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td>
                <td>{s.customer.code}</td><td>{s.destCountry}</td>
                <td className="r">{Number(s.actualWeight)}</td><td className="r">{s.inScanWeight ? Number(s.inScanWeight) : '–'}</td><td className="r">{Number(s.chargeableWeight)}</td>
                <td><Badge value={s.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
