'use client';

import Link from 'next/link';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction } from '@/components/ui';
import { api } from '@/lib/api';

/** Upload the vendor's AWB-wise weight and charges (from their bill or portal) as the actual cost. */
export default function VendorCosts() {
  const [csv, setCsv] = useState('');
  const [res, setRes] = useState<any>(null);
  const act = useAction();

  async function run(dryRun: boolean) {
    const r = await act.run(() => api('/purchase/vendor-costs/import', { body: { csv, dryRun } }));
    if (r) setRes(r);
  }
  async function file(f?: File) {
    if (f) setCsv(await f.text());
  }

  return (
    <Shell title="Vendor cost import">
      <h1>Vendor cost import</h1>
      <div className="panel">
        <p className="muted">
          CSV columns: <b>awb</b> (our AWB or the vendor&apos;s forwarding no.), <b>weight</b>, and either <b>amount</b> or the split <b>freight, fsc, oda, duty, other</b>.
          Check first, then import. A vendor bill entered under Vendor bills sets the cost too.
        </p>
        <div className="row" style={{ marginBottom: 8 }}>
          <input type="file" accept=".csv,text/csv" onChange={(e) => file(e.target.files?.[0])} />
        </div>
        <textarea rows={8} style={{ width: '100%', fontFamily: 'monospace' }} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'awb,weight,freight,fsc,other\nCC00000123,2.5,1450,290,0'} />
        <div className="row" style={{ marginTop: 8 }}>
          <button disabled={!csv || act.busy} onClick={() => run(true)}>Check</button>
          <button className="primary" disabled={!csv || act.busy || !res?.dryRun || !res.ok} onClick={() => run(false)}>Import {res?.dryRun && res.ok ? `${res.ok} rows` : ''}</button>
        </div>
      </div>
      <ErrorBox error={act.error} />
      {res && (
        <div className="panel">
          <h2>{res.dryRun ? 'Check result' : 'Imported'}: {res.ok} ok, {res.failed} with errors</h2>
          <table>
            <thead><tr><th>Row</th><th>AWB</th><th>Result</th></tr></thead>
            <tbody>
              {res.results.map((r: any, i: number) => (
                <tr key={i}><td>{r.row}</td><td>{r.awbNo ? <Link href={`/shipments/${r.awbNo}`}>{r.awbNo}</Link> : r.ref ?? ''}</td><td className={r.ok ? '' : 'neg'}>{r.ok ? `₹ ${r.cost ?? ''}` : r.error}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
