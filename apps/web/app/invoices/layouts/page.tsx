'use client';

import { useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

type Opt = { key: string; label: string };
type Catalog = { columns: Opt[]; company: Opt[]; options: Opt[]; customer: Opt[] };
type Col = { key: string; width: number };
type Layout = {
  id?: string; code: string; name: string; description?: string; prefix?: string; suffix?: string; isSystemDefault: boolean; isNtd: boolean; isVat: boolean;
  companyNameColor?: string; paymentInfo?: string; active: boolean; columns: Col[]; charges: { code: string; width: number }[]; company: string[]; options: string[]; customer: string[];
};
const blank = (): Layout => ({
  code: '', name: 'Tax Invoice', isSystemDefault: false, isNtd: false, isVat: false, active: true, companyNameColor: '#1f2937',
  columns: ['sr_no', 'awb_no', 'booking_date', 'destination', 'service', 'pcs', 'ch_weight', 'freight', 'fsc', 'total_other_charge', 'taxable'].map((key) => ({ key, width: 80 })),
  charges: [], company: ['dis_company_name', 'dis_company_address', 'dis_company_gst', 'dis_bank_detail', 'dis_sac_code'], options: ['dis_taxa_amt', 'dis_igst_total', 'dis_cgst_total', 'dis_sgst_total', 'dis_gst_per'], customer: ['dis_customer_gst'],
});

/** ITD Custom Invoice: invoice print layouts (columns, charge columns, what to show). */
export default function InvoiceLayouts() {
  const cat = useApi<Catalog>('/custom-invoices/catalog');
  const list = useApi<Layout[]>('/custom-invoices');
  const charges = useApi<{ code: string; name: string }[]>('/charge-master');
  const act = useAction();
  const [f, setF] = useState<Layout | null>(null);
  const [q, setQ] = useState('');
  const canEdit = can('invoice:update');
  const labels = Object.fromEntries((cat.data?.columns ?? []).map((c) => [c.key, c.label]));

  async function save() {
    if (!f) return;
    const r = await act.run(() => api<Layout>(f.id ? `/custom-invoices/${f.id}` : '/custom-invoices', { method: f.id ? 'PUT' : 'POST', body: { ...f, id: undefined } }));
    if (r) { setF(r); list.reload(); }
  }
  const toggle = (sec: 'company' | 'options' | 'customer', k: string) => f && setF({ ...f, [sec]: f[sec].includes(k) ? f[sec].filter((x) => x !== k) : [...f[sec], k] });
  const move = (i: number, d: number) => {
    if (!f) return;
    const c = [...f.columns];
    const j = i + d;
    if (j < 0 || j >= c.length) return;
    [c[i], c[j]] = [c[j], c[i]];
    setF({ ...f, columns: c });
  };
  const flagGrid = (sec: 'company' | 'options' | 'customer', title: string) => (
    <fieldset className="sw">
      <legend>{title} ({f![sec].length}/{cat.data![sec].length})</legend>
      <div className="sw-grid">
        {cat.data![sec].filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase())).map((o) => (
          <label key={o.key} className="sf-check"><input type="checkbox" checked={f![sec].includes(o.key)} disabled={!canEdit} onChange={() => toggle(sec, o.key)} /> {o.label}</label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <Shell title="Custom invoice">
      <div className="row" style={{ marginBottom: 8 }}>
        <h1 style={{ margin: 0 }}>Custom invoice</h1>
        <div className="spacer" />
        {canEdit && <button className="primary" onClick={() => setF(blank())}>New layout</button>}
      </div>
      <ErrorBox error={list.error || cat.error || act.error} />
      <div className="panel">
        <table>
          <thead><tr><th>Code</th><th>Invoice header</th><th>Columns</th><th>Default</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {(list.data ?? []).map((l) => (
              <tr key={l.id}>
                <td><b>{l.code}</b></td><td>{l.name}</td><td>{l.columns.length} + {l.charges.length} charges</td><td>{l.isSystemDefault ? 'System default' : ''}</td><td>{l.active ? 'Active' : 'Inactive'}</td>
                <td><button className="link" onClick={() => setF(l)}>{canEdit ? 'Edit' : 'View'}</button></td>
              </tr>
            ))}
            {list.data?.length === 0 && <tr><td colSpan={6} className="muted">No layouts yet. Invoices print in the built-in layout.</td></tr>}
          </tbody>
        </table>
        <p className="muted" style={{ fontSize: 11.5 }}>A customer prints with the layout picked in Customer form &gt; Options &gt; Custom invoice, else the system default, else the built-in invoice.</p>
      </div>
      {f && cat.data && (
        <div className="panel sec tone-blue">
          <div className="row"><h2 style={{ margin: 0 }}>{f.id ? `Layout ${f.code}` : 'New layout'}</h2><div className="spacer" />
            <button onClick={() => setF(null)}>Close</button>{canEdit && <button className="primary" disabled={act.busy} onClick={save}>{act.busy ? 'Saving…' : 'Save'}</button>}</div>
          <div className="addr-grid dense-grid" style={{ marginTop: 8 }}>
            <label>Code *<input value={f.code} maxLength={20} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></label>
            <label>Invoice header *<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label>Invoice no. prefix<input value={f.prefix ?? ''} onChange={(e) => setF({ ...f, prefix: e.target.value || undefined })} /></label>
            <label>Invoice no. suffix<input value={f.suffix ?? ''} onChange={(e) => setF({ ...f, suffix: e.target.value || undefined })} /></label>
            <label>Company name colour<input type="color" value={f.companyNameColor ?? '#1f2937'} onChange={(e) => setF({ ...f, companyNameColor: e.target.value })} /></label>
            <label className="inline-check"><input type="checkbox" checked={f.isSystemDefault} onChange={(e) => setF({ ...f, isSystemDefault: e.target.checked })} /> System default</label>
            <label className="inline-check"><input type="checkbox" checked={f.isNtd} onChange={(e) => setF({ ...f, isNtd: e.target.checked })} /> NTD invoice</label>
            <label className="inline-check"><input type="checkbox" checked={f.isVat} onChange={(e) => setF({ ...f, isVat: e.target.checked })} /> VAT invoice</label>
            <label className="inline-check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
            <label className="span2">Description<textarea rows={2} value={f.description ?? ''} onChange={(e) => setF({ ...f, description: e.target.value || undefined })} /></label>
            <label className="span2">Payment info (printed at the bottom)<textarea rows={2} value={f.paymentInfo ?? ''} onChange={(e) => setF({ ...f, paymentInfo: e.target.value || undefined })} /></label>
          </div>
          <h3 style={{ margin: '10px 0 4px', fontSize: 13 }}>Invoice columns (order and width in px)</h3>
          <div className="ci-cols">
            <table>
              <thead><tr><th>#</th><th>Column</th><th>Width</th><th></th></tr></thead>
              <tbody>
                {f.columns.map((c, i) => (
                  <tr key={c.key}>
                    <td>{i + 1}</td><td>{labels[c.key] ?? c.key}</td>
                    <td><input type="number" min={10} max={600} value={c.width} style={{ width: 70 }} onChange={(e) => setF({ ...f, columns: f.columns.map((x, j) => (j === i ? { ...x, width: Number(e.target.value) } : x)) })} /></td>
                    <td><button className="link" onClick={() => move(i, -1)}>↑</button> <button className="link" onClick={() => move(i, 1)}>↓</button> <button className="link" onClick={() => setF({ ...f, columns: f.columns.filter((_, j) => j !== i) })}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div>
              <label>Add column<select value="" onChange={(e) => e.target.value && setF({ ...f, columns: [...f.columns, { key: e.target.value, width: 80 }] })}>
                <option value="">Pick a column…</option>
                {cat.data.columns.filter((c) => !f.columns.some((x) => x.key === c.key)).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select></label>
              <label>Add charge column<select value="" onChange={(e) => e.target.value && setF({ ...f, charges: [...f.charges, { code: e.target.value, width: 80 }] })}>
                <option value="">Pick a charge…</option>
                {(charges.data ?? []).filter((c) => !f.charges.some((x) => x.code === c.code)).map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
              </select></label>
              {f.charges.map((c, i) => (
                <div key={c.code} className="row" style={{ gap: 6, marginTop: 4 }}>
                  <span style={{ minWidth: 80 }}>{c.code}</span>
                  <input type="number" min={10} max={600} value={c.width} style={{ width: 70 }} onChange={(e) => setF({ ...f, charges: f.charges.map((x, j) => (j === i ? { ...x, width: Number(e.target.value) } : x)) })} />
                  <button className="link" onClick={() => setF({ ...f, charges: f.charges.filter((_, j) => j !== i) })}>Remove</button>
                </div>
              ))}
            </div>
          </div>
          <div className="row" style={{ margin: '10px 0 4px' }}><input placeholder="Find a setting" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} /></div>
          {flagGrid('company', 'Company details')}
          {flagGrid('options', 'Invoice options')}
          {flagGrid('customer', 'Customer details')}
        </div>
      )}
    </Shell>
  );
}
