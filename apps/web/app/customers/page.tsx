'use client';

import { FormEvent, useState } from 'react';
import CustomerAlerts from '@/components/CustomerAlerts';
import CustomerBilling from '@/components/CustomerBilling';
import PortalLogins from '@/components/PortalLogins';
import Shell from '@/components/Shell';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt } from '@/lib/api';

const FIELDS = [
  ['code', 'Code *'], ['name', 'Name *'], ['contactPerson', 'Contact person'], ['email', 'Email'], ['phone', 'Phone'],
  ['address', 'Address'], ['city', 'City'], ['state', 'State (for GST)'], ['pincode', 'Pincode'], ['gstin', 'GSTIN'],
  ['pan', 'PAN'], ['iec', 'IEC'], ['adCode', 'AD code (export bank)'], ['lutNo', 'LUT no.'], ['lutValidTill', 'LUT valid till'], ['creditLimit', 'Credit limit'],
] as const;

export default function Customers() {
  const [q, setQ] = useState('');
  const list = useApi<{ items: any[]; total: number }>(`/customers?pageSize=200${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  const [f, setF] = useState<Record<string, string>>({});
  const [editId, setEditId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [logins, setLogins] = useState<any | null>(null);
  const [alerts, setAlerts] = useState<any | null>(null);
  const [billing, setBilling] = useState<any | null>(null);
  const act = useAction();

  async function save(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
    if (body.creditLimit) body.creditLimit = Number(body.creditLimit);
    if (typeof body.lutValidTill === 'string') body.lutValidTill = body.lutValidTill.slice(0, 10);
    const r = await act.run(() => (editId ? api(`/customers/${editId}`, { method: 'PATCH', body }) : api('/customers', { body })));
    if (r) {
      setOpen(false);
      await list.reload();
    }
  }

  return (
    <Shell title="Customers">
      <div className="row" style={{ marginBottom: 12 }}>
        <h1 style={{ margin: 0 }}>Customers</h1>
        <input placeholder="Search code, name, GSTIN" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="spacer" />
        {can('customers:create') && <button className="primary" onClick={() => { setF({}); setEditId(null); setOpen(true); }}>New customer</button>}
      </div>
      <ErrorBox error={act.error || list.error} />
      {open && (
        <form className="panel" onSubmit={save}>
          <div className="grid4">
            {FIELDS.map(([k, label]) => (
              <label key={k}>{label}<input type={k === 'lutValidTill' ? 'date' : 'text'} value={k === 'lutValidTill' ? (f[k] ?? '').slice(0, 10) : (f[k] ?? '')} required={label.endsWith('*')} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
            ))}
            <label>Billing company<select value={f.billingCompanyId ?? ''} onChange={(e) => setF({ ...f, billingCompanyId: e.target.value })}><option value="">–</option>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <div className="spacer" />
            <button type="button" onClick={() => setOpen(false)}>Close</button>
            <button className="primary" disabled={act.busy}>Save</button>
          </div>
        </form>
      )}
      {logins && <PortalLogins key={logins.id} customer={logins} onClose={() => setLogins(null)} />}
      {alerts && <CustomerAlerts key={alerts.id} customer={alerts} onClose={() => setAlerts(null)} />}
      {billing && <CustomerBilling key={billing.id} customer={billing} onClose={() => setBilling(null)} />}
      <div className="panel">
        <table>
          <thead><tr><th>Code</th><th>Name</th><th>City / state</th><th>GSTIN</th><th>Phone</th><th className="r">Credit limit</th><th>Active</th><th></th></tr></thead>
          <tbody>
            {list.data?.items.map((c) => (
              <tr key={c.id}>
                <td>{c.code}</td><td>{c.name}</td><td>{c.city} {c.state}</td><td>{c.gstin}</td><td>{c.phone}</td><td className="r">{fmt.money(c.creditLimit)}</td><td>{c.active ? 'Yes' : 'No'}</td>
                <td className="row" style={{ gap: 10 }}><button className="link" onClick={() => setLogins(c)}>Portal logins</button><button className="link" onClick={() => setAlerts(c)}>Alerts</button><button className="link" onClick={() => setBilling(c)}>Billing</button>{can('customers:update') && <button className="link" onClick={() => { setEditId(c.id); setF(Object.fromEntries(Object.entries(c).filter(([k, v]) => typeof v !== 'object' || v === null).map(([k, v]) => [k, v === null ? '' : String(v)])) as any); setOpen(true); }}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
