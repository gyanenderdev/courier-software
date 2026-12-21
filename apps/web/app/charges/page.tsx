'use client';

import { FormEvent, useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const FLAGS = [
  ['applyFsc', 'FSC applies - sales'], ['applyFscPurchase', 'FSC applies - purchase'], ['taxable', 'GST applies'], ['isManual', 'Is manual'], ['isDefault', 'Is default'],
  ['customerOptional', 'Is customer optional'], ['vendorOptional', 'Is vendor optional'], ['specialService', 'Is special service'], ['editableName', 'Edit name on AWB'],
  ['hideInInvoice', 'Hide in invoice'], ['showOnAwb', 'Display in AWB applied charges'], ['showInDutyInvoice', 'Show in duty invoice'], ['drsAttemptCharge', 'Apply DRS attempt charge'],
] as const;
type FlagKey = (typeof FLAGS)[number][0];
type Charge = { id: string; code: string; name: string; basis: string; defaultAmount: string; sac: string | null; active: boolean; sortOrder: number } & Record<FlagKey, boolean>;
const BASIS: Record<string, string> = { FIXED: 'Fixed ₹ per AWB', PER_KG: '₹ per kg', PERCENT: '% of freight' };
const blank: { code: string; name: string; basis: string; defaultAmount: string; sac: string } & Record<FlagKey, boolean> = {
  code: '', name: '', basis: 'FIXED', defaultAmount: '0', sac: '',
  applyFsc: false, applyFscPurchase: false, taxable: true, isManual: false, isDefault: false, customerOptional: false, vendorOptional: false,
  specialService: false, editableName: false, hideInInvoice: false, showOnAwb: true, showInDutyInvoice: false, drsAttemptCharge: false,
};

/** Charge master: the extra charges staff can add on an AWB's Sales Billing tab. */
export default function Charges() {
  const list = useApi<Charge[]>('/charge-master');
  const act = useAction();
  const [f, setF] = useState(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const canAdd = can('contracts:create');
  const canEdit = can('contracts:update');

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = { ...f, defaultAmount: Number(f.defaultAmount || 0), sac: f.sac || null };
    const r = await act.run(() => (editId ? api(`/charge-master/${editId}`, { method: 'PATCH', body }) : api('/charge-master', { body })));
    if (r) {
      setF(blank);
      setEditId(null);
      await list.reload();
    }
  }
  async function toggle(c: Charge) {
    if (await act.run(() => api(`/charge-master/${c.id}`, { method: 'PATCH', body: { active: !c.active } }))) await list.reload();
  }
  async function defaults() {
    const r = await act.run(() => api<{ added: number }>('/charge-master/load-defaults', { method: 'POST' }));
    if (r) await list.reload();
  }
  const rows = (list.data ?? []).filter((c) => !q || `${c.code} ${c.name}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <Shell title="Charge master">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Charge master</h1>
        <div className="spacer" />
        {canAdd && <button onClick={defaults}>Add common charges</button>}
      </div>
      <ErrorBox error={act.error || list.error} />
      {(canAdd || (canEdit && editId)) && (
        <form className="panel" onSubmit={save}>
          <h2>{editId ? `Edit ${f.code}` : 'New charge'}</h2>
          <div className="grid4">
            <label>Code<input required maxLength={20} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></label>
            <label>Name<input required maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label>Basis<select value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}>{Object.entries(BASIS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label>Default amount<input type="number" min={0} step="0.01" value={f.defaultAmount} onChange={(e) => setF({ ...f, defaultAmount: e.target.value })} /></label>
            <label>SAC<input maxLength={10} value={f.sac} onChange={(e) => setF({ ...f, sac: e.target.value })} /></label>
          </div>
          <div className="checks" style={{ marginTop: 8, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '4px 12px' }}>
            {FLAGS.map(([k, l]) => (
              <label key={k} className="check"><input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{l}</label>
            ))}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <div className="spacer" />
            {editId && <button type="button" onClick={() => { setEditId(null); setF(blank); }}>Cancel</button>}
            <button className="primary" disabled={act.busy}>{editId ? 'Save' : 'Add charge'}</button>
          </div>
        </form>
      )}
      <div className="panel">
        <div className="row" style={{ marginBottom: 8 }}>
          <input placeholder="Search code or name" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
          <span className="muted">{rows.length} charges</span>
        </div>
        <table>
          <thead><tr><th>Code</th><th>Name</th><th>Basis</th><th className="r">Default</th><th>SAC</th><th>FSC sale / buy</th><th>GST</th><th>Manual</th><th>Default</th><th>In invoice</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className={c.active ? '' : 'muted'}>
                <td><b>{c.code}</b></td><td>{c.name}</td><td>{BASIS[c.basis] ?? c.basis}</td><td className="r">{fmt.money(c.defaultAmount)}</td>
                <td>{c.sac ?? '–'}</td><td>{c.applyFsc ? 'Yes' : '–'} / {c.applyFscPurchase ? 'Yes' : '–'}</td><td>{c.taxable ? 'Yes' : 'Outside GST'}</td>
                <td>{c.isManual ? 'Yes' : '–'}</td><td>{c.isDefault ? 'Yes' : '–'}</td><td>{c.hideInInvoice ? 'Hidden' : 'Shown'}</td><td>{c.active ? 'Active' : 'Off'}</td>
                <td>
                  {canEdit && <button className="link" onClick={() => { setEditId(c.id); setF({ ...blank, ...Object.fromEntries(FLAGS.map(([k]) => [k, c[k]])), code: c.code, name: c.name, basis: c.basis, defaultAmount: String(c.defaultAmount), sac: c.sac ?? '' }); window.scrollTo(0, 0); }}>Edit</button>}
                  {canEdit && <> · <button className="link" onClick={() => toggle(c)}>{c.active ? 'Switch off' : 'Switch on'}</button></>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
