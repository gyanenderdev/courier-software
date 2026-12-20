'use client';

import { FormEvent, useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';

export default function EInvoiceSettings() {
  const companies = useApi<any[]>('/companies');
  const [companyId, setCompanyId] = useState('');
  const settings = useApi<any>(companyId ? `/einvoice/settings/${companyId}` : null);
  const [f, setF] = useState<any>({});
  const [saved, setSaved] = useState(false);
  const act = useAction();
  useEffect(() => { if (!companyId && companies.data?.length) setCompanyId(companies.data[0].id); }, [companies.data, companyId]);
  useEffect(() => { if (settings.data) setF(settings.data); }, [settings.data]);
  const company = companies.data?.find((c) => c.id === companyId);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    const body = { enabled: !!f.enabled, from: f.from || undefined, autoGenerate: !!f.autoGenerate, thirtyDayRule: !!f.thirtyDayRule, pincode: f.pincode || undefined, city: f.city || undefined };
    const r = await act.run(() => api(`/einvoice/settings/${companyId}`, { method: 'PUT', body }));
    if (r) { setF(r); setSaved(true); }
  }
  const check = (k: string, label: string, hint: string) => (
    <label className="check-row"><input type="checkbox" checked={!!f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /><span><b>{label}</b><br /><span className="muted">{hint}</span></span></label>
  );

  return (
    <Shell title="E-invoice settings">
      <h1>E-invoice settings</h1>
      <ErrorBox error={act.error || companies.error || settings.error} />
      {settings.data?.mode === 'SANDBOX' && (
        <div className="hold-banner">Sandbox mode: IRNs are made locally for testing and are <b>not</b> reported to GST. Live IRNs start when the GSP login is added to the server settings.</div>
      )}
      <form className="panel" onSubmit={save} style={{ maxWidth: 760 }}>
        <label style={{ maxWidth: 360, marginBottom: 12 }}>Company<select value={companyId} onChange={(e) => setCompanyId(e.target.value)}>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
        {company && <p className="muted">GSTIN {company.gstin || 'not set (add it in the company master first)'} · {company.state}</p>}
        {check('enabled', 'E-invoicing is on for this company', 'Invoices and credit / debit notes to customers with a GSTIN (and export invoices) get an IRN')}
        {check('autoGenerate', 'Generate IRN when an invoice or note is saved', 'Otherwise use Generate IRN on the invoice or the register')}
        {check('thirtyDayRule', 'Turnover 10 crore or more (30-day rule)', 'The IRP refuses documents older than 30 days')}
        <div className="grid2" style={{ marginTop: 10 }}>
          <label>Start date<input type="date" value={f.from ?? ''} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
          <label>Company pincode<input value={f.pincode ?? ''} onChange={(e) => setF({ ...f, pincode: e.target.value })} placeholder="6 digits" maxLength={6} /></label>
          <label>Company city / location<input value={f.city ?? ''} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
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
