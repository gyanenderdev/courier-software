'use client';

import { FormEvent, useState } from 'react';
import HistoryButton from '@/components/History';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

type Series = { id: string; prefix: string; suffix: string; name: string | null; code: string | null; invoiceHead: string | null; nextNo: number; width: number; active: boolean };
type Company = Record<string, any> & { id: string; code: string; name: string; active: boolean; series: Series[] };

const FIELDS: [string, string, string?][] = [
  ['code', 'Code *'], ['name', 'Name *'], ['gstin', 'GST number'], ['pan', 'PAN'], ['cin', 'CIN'], ['sacCode', 'SAC code'],
  ['email', 'Email', 'email'], ['phone', 'Contact no.'], ['website', 'Website'], ['city', 'City'], ['state', 'State *'], ['stateCode', 'GST state code'],
  ['pincode', 'Pincode'], ['bankName', 'Bank name'], ['bankAccNo', 'Bank account no.'], ['bankIfsc', 'Bank IFSC'],
];
const blank: Record<string, any> = { active: true };

/** ITD Master > Company, with its invoice ranges (ITD Invoice Range master). */
export default function Companies() {
  const list = useApi<Company[]>('/companies');
  const act = useAction();
  const [f, setF] = useState<Record<string, any> | null>(null);
  const [q, setQ] = useState('');
  const edit = can('companies:update');

  async function save(e: FormEvent) {
    e.preventDefault();
    const { id, series, createdAt, updatedAt, customsSettings, tallySettings, einvoiceSettings, ...body } = f!;
    for (const k of Object.keys(body)) if (body[k] === '') body[k] = null;
    if (await act.run(() => api(id ? `/companies/${id}` : '/companies', { method: id ? 'PATCH' : 'POST', body }))) {
      setF(null);
      await list.reload();
    }
  }
  const rows = (list.data ?? []).filter((c) => !q || `${c.code} ${c.name} ${c.gstin ?? ''}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <Shell title="Companies">
      <div className="row" style={{ marginBottom: 8 }}>
        <h1 style={{ margin: 0 }}>Billing companies</h1>
        <div className="spacer" />
        {can('companies:create') && <button className="primary" onClick={() => setF({ ...blank })}>New company</button>}
      </div>
      <ErrorBox error={act.error || list.error} />
      {f && (
        <form className="panel" onSubmit={save}>
          <h2>{f.id ? `Edit ${f.code}` : 'New company'}</h2>
          <div className="grid4">
            {FIELDS.map(([k, label, type]) => (
              <label key={k}>{label}<input type={type ?? 'text'} required={label.endsWith('*')} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: k === 'code' || k === 'gstin' || k === 'pan' || k === 'bankIfsc' ? e.target.value.toUpperCase() : e.target.value })} /></label>
            ))}
          </div>
          <label style={{ marginTop: 8 }}>Address<textarea rows={2} value={f.address ?? ''} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
          <div className="row" style={{ marginTop: 8 }}>
            <label className="check-inline"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active</label>
            <div className="spacer" />
            <button type="button" onClick={() => setF(null)}>Cancel</button>
            <button className="primary" disabled={act.busy}>Save</button>
          </div>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <input placeholder="Code, name or GST" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
          <span className="muted">{rows.length} companies</span>
        </div>
        <div className="table-scroll"><table>
          <thead><tr><th>Code</th><th>Name</th><th>Email</th><th>Contact</th><th>Website</th><th>City</th><th>State</th><th>PAN</th><th>CIN</th><th>GST</th><th>SAC</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td><b>{c.code}</b></td><td>{c.name}</td><td>{c.email ?? ''}</td><td>{c.phone ?? ''}</td><td>{c.website ?? ''}</td><td>{c.city ?? ''}</td><td>{c.state}</td>
                <td>{c.pan ?? ''}</td><td>{c.cin ?? ''}</td><td>{c.gstin ?? ''}</td><td>{c.sacCode ?? ''}</td>
                <td>{c.active ? <span className="badge DELIVERED">Active</span> : <span className="badge">Inactive</span>}</td>
                <td className="nowrap">{edit && <button className="link" onClick={() => setF({ ...c })}>Edit</button>}<HistoryButton entity="company" id={c.id} title={`Company ${c.code}`} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
      {rows.map((c) => <Ranges key={c.id} c={c} edit={edit} reload={list.reload} />)}
    </Shell>
  );
}

const blankSeries = { prefix: '', suffix: '', name: '', code: '', invoiceHead: '', nextNo: 1, width: 5, active: true };

function Ranges({ c, edit, reload }: { c: Company; edit: boolean; reload: () => Promise<void> }) {
  const act = useAction();
  const [s, setS] = useState<any>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    const { id, companyId, ...body } = s;
    body.nextNo = Number(body.nextNo);
    body.width = Number(body.width);
    for (const k of ['name', 'code', 'invoiceHead']) if (body[k] === '') body[k] = null;
    if (await act.run(() => api(id ? `/companies/${c.id}/invoice-series/${id}` : `/companies/${c.id}/invoice-series`, { method: id ? 'PATCH' : 'POST', body }))) {
      setS(null);
      await reload();
    }
  }
  const sample = (x: any) => `${x.prefix}${String(x.nextNo).padStart(Number(x.width) || 1, '0')}${x.suffix ?? ''}`;
  return (
    <div className="panel">
      <div className="row">
        <h2 style={{ margin: 0 }}>Invoice ranges · {c.code}</h2>
        <div className="spacer" />
        {edit && <button onClick={() => setS({ ...blankSeries })}>Add range</button>}
      </div>
      <ErrorBox error={act.error} />
      {s && (
        <form className="grid4" onSubmit={save} style={{ marginTop: 8 }}>
          <label>Name<input value={s.name ?? ''} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
          <label>Code<input value={s.code ?? ''} onChange={(e) => setS({ ...s, code: e.target.value.toUpperCase() })} /></label>
          <label>Prefix *<input required value={s.prefix} onChange={(e) => setS({ ...s, prefix: e.target.value })} /></label>
          <label>Suffix<input value={s.suffix ?? ''} onChange={(e) => setS({ ...s, suffix: e.target.value })} /></label>
          <label>Next number<input type="number" min={1} value={s.nextNo} onChange={(e) => setS({ ...s, nextNo: e.target.value })} /></label>
          <label>Digits<input type="number" min={1} max={10} value={s.width} onChange={(e) => setS({ ...s, width: e.target.value })} /></label>
          <label>Invoice head<input value={s.invoiceHead ?? ''} onChange={(e) => setS({ ...s, invoiceHead: e.target.value })} /></label>
          <label>Next invoice no.<input disabled value={sample(s)} /></label>
          <div className="row" style={{ gridColumn: '1 / -1' }}>
            <label className="check-inline"><input type="checkbox" checked={s.active} onChange={(e) => setS({ ...s, active: e.target.checked })} />Active</label>
            <div className="spacer" />
            <button type="button" onClick={() => setS(null)}>Cancel</button>
            <button className="primary" disabled={act.busy}>Save</button>
          </div>
        </form>
      )}
      <div className="table-scroll"><table style={{ marginTop: 8 }}>
        <thead><tr><th>Name</th><th>Code</th><th>Prefix</th><th>Suffix</th><th>Next no.</th><th>Invoice head</th><th>Status</th><th /></tr></thead>
        <tbody>
          {c.series.map((x) => (
            <tr key={x.id}>
              <td>{x.name ?? ''}</td><td>{x.code ?? ''}</td><td>{x.prefix}</td><td>{x.suffix}</td><td><b>{sample(x)}</b></td><td>{x.invoiceHead ?? ''}</td>
              <td>{x.active ? 'Active' : 'Inactive'}</td>
              <td className="nowrap">{edit && <button className="link" onClick={() => setS({ ...x })}>Edit</button>}<HistoryButton entity="invoice_series" id={x.id} title={`Invoice range ${x.prefix}`} /></td>
            </tr>
          ))}
          {!c.series.length && <tr><td colSpan={8} className="muted">No invoice range yet.</td></tr>}
        </tbody>
      </table></div>
    </div>
  );
}
