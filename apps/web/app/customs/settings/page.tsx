'use client';

import { FormEvent, useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';

const FIELDS = [
  ['courierName', 'Courier name on documents', 'Defaults to the company name'],
  ['courierRegNo', 'Courier registration no.', 'Authorised courier registration under the courier regulations'],
  ['exportPort', 'Export port code', 'e.g. INDEL4 (Delhi air cargo)'],
  ['importPort', 'Import port code', 'e.g. INDEL4'],
  ['airportName', 'Airport / courier terminal', 'Printed on CSB / CBE'],
] as const;

export default function CustomsSettings() {
  const companies = useApi<any[]>('/companies');
  const [companyId, setCompanyId] = useState('');
  const settings = useApi<Record<string, string>>(companyId ? `/customs/settings/${companyId}` : null);
  const [f, setF] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const act = useAction();
  useEffect(() => { if (!companyId && companies.data?.length) setCompanyId(companies.data[0].id); }, [companies.data, companyId]);
  useEffect(() => { if (settings.data) setF(settings.data); }, [settings.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    const body = Object.fromEntries(FIELDS.map(([k]) => [k, f[k] || null]));
    if (await act.run(() => api(`/customs/settings/${companyId}`, { method: 'PUT', body }))) setSaved(true);
  }

  return (
    <Shell title="Customs settings">
      <h1>Customs settings</h1>
      <ErrorBox error={act.error || companies.error || settings.error} />
      <form className="panel" onSubmit={save} style={{ maxWidth: 760 }}>
        <label style={{ maxWidth: 360, marginBottom: 12 }}>Company<select value={companyId} onChange={(e) => setCompanyId(e.target.value)}>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <div className="grid2">
          {FIELDS.map(([k, label, hint]) => (
            <label key={k}>{label}<input value={f[k] ?? ''} placeholder={hint} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          {saved && <span className="muted">Saved.</span>}
          <div className="spacer" />
          <button className="primary" disabled={act.busy || !companyId}>Save</button>
        </div>
      </form>
    </Shell>
  );
}
