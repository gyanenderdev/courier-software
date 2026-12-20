'use client';

import Link from 'next/link';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction } from '@/components/ui';
import { api, openFile } from '@/lib/api';

export default function BulkImport() {
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [res, setRes] = useState<any>(null);
  const act = useAction();

  async function pick(file?: File) {
    if (!file) return;
    if (file.size > 5_000_000) return act.setError('File is larger than 5 MB');
    setFileName(file.name);
    setCsv(await file.text());
    setRes(null);
  }
  const run = (dryRun: boolean) => act.run(async () => setRes(await api('/shipments/import', { body: { csv, dryRun } })));

  return (
    <Shell title="Bulk import">
      <h1>Bulk AWB import</h1>
      <div className="panel">
        <p>Upload a CSV with one AWB per row. <button className="link" onClick={() => act.run(() => openFile('/shipments/import/template', 'awb-import-template.csv'))}>Download the template</button> (Excel: Save As → CSV UTF-8). Leave <code>awb_no</code> blank to auto-number. Rates are applied from the contracts, same as a manual booking.</p>
        <div className="row">
          <label>CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => pick(e.target.files?.[0])} /></label>
          <button disabled={!csv || act.busy} onClick={() => run(true)}>Check only</button>
          <button className="primary" disabled={!csv || act.busy} onClick={() => run(false)}>{act.busy ? 'Working…' : 'Import'}</button>
          {fileName && <span className="muted">{fileName}</span>}
        </div>
      </div>
      <ErrorBox error={act.error} />
      {res && (
        <div className="panel">
          <h2>{res.dryRun ? 'Check result' : 'Imported'}: {res.ok} OK, {res.failed} with errors (of {res.total})</h2>
          {res.dryRun && res.failed === 0 && <div className="notice">All rows look fine. Click Import to book them.</div>}
          <table>
            <thead><tr><th>Row</th><th>Result</th><th>AWB / error</th></tr></thead>
            <tbody>
              {res.results.map((r: any) => (
                <tr key={r.row}>
                  <td>{r.row}</td>
                  <td>{r.ok ? 'OK' : <span style={{ color: 'var(--bad)' }}>Error</span>}</td>
                  <td>{r.ok ? (r.awbNo && !res.dryRun ? <Link href={`/shipments/${r.awbNo}`}>{r.awbNo}</Link> : r.awbNo ?? 'auto number') : r.error}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
