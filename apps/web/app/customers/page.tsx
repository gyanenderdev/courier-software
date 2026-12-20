'use client';

import Link from 'next/link';
import { useState } from 'react';
import Shell from '@/components/Shell';
import { ErrorBox, useApi } from '@/components/ui';
import { can, fmt } from '@/lib/api';
import { qs } from '@/lib/reports';

/** ITD Customer list with its filters; the full form opens on its own page with tabs. */
export default function Customers() {
  const [flt, setFlt] = useState({ q: '', customerType: '', salesmanId: '', parentCustomerId: '', originHubId: '', active: '' });
  const list = useApi<{ items: any[]; total: number }>(`/customers?${qs({ pageSize: '200', ...flt })}`);
  const hubs = useApi<any[]>('/hubs');
  const staff = useApi<any[]>(can('awb:view') ? '/staff' : null);
  const parents = useApi<{ items: any[] }>('/customers?pageSize=500');
  const set = (k: string, v: string) => setFlt({ ...flt, [k]: v });
  const hubCode = (id?: string) => hubs.data?.find((h) => h.id === id)?.code ?? '';
  const person = (id?: string) => staff.data?.find((u) => u.id === id)?.name ?? '';

  return (
    <Shell title="Customers">
      <div className="row" style={{ marginBottom: 10 }}>
        <h1 style={{ margin: 0 }}>Customers</h1>
        <span className="muted">{list.data?.total ?? ''} found</span>
        <div className="spacer" />
        {can('customers:create') && <Link className="btn primary" href="/customers/form">New customer</Link>}
      </div>
      <div className="panel compact filters">
        <label>Search<input placeholder="Code, name, account, GSTIN, phone" value={flt.q} onChange={(e) => set('q', e.target.value)} /></label>
        <label>Type<select value={flt.customerType} onChange={(e) => set('customerType', e.target.value)}><option value="">All</option>{['Corporate', 'Retail', 'Franchise', 'Agent', 'E-commerce'].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Salesman<select value={flt.salesmanId} onChange={(e) => set('salesmanId', e.target.value)}><option value="">All</option>{staff.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        <label>Parent customer<select value={flt.parentCustomerId} onChange={(e) => set('parentCustomerId', e.target.value)}><option value="">All</option>{parents.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></label>
        <label>Origin hub<select value={flt.originHubId} onChange={(e) => set('originHubId', e.target.value)}><option value="">All</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
        <label>Status<select value={flt.active} onChange={(e) => set('active', e.target.value)}><option value="">All</option><option value="true">Active</option><option value="false">Inactive</option></select></label>
      </div>
      <ErrorBox error={list.error} />
      <div className="panel compact">
        <table className="dense">
          <thead><tr><th>Code</th><th>Account</th><th>Name</th><th>Type</th><th>City / state</th><th>GSTIN</th><th>Phone</th><th>Salesman</th><th>Hub</th><th className="r">Credit limit</th><th>Active</th><th></th></tr></thead>
          <tbody>
            {list.data?.items.map((c) => (
              <tr key={c.id}>
                <td>{c.code}</td><td>{c.accountCode}</td><td>{c.name}</td><td>{c.customerType}</td><td>{c.city} {c.state}</td><td>{c.gstin}</td><td>{c.phone}</td>
                <td>{person(c.salesmanId)}</td><td>{hubCode(c.originHubId)}</td><td className="r">{fmt.money(c.creditLimit)}</td><td>{c.active ? 'Yes' : 'No'}</td>
                <td><Link href={`/customers/form?id=${c.id}`}>{can('customers:update') ? 'Open / edit' : 'Open'}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
