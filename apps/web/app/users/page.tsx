'use client';

import Link from 'next/link';
import { useState } from 'react';
import HistoryButton from '@/components/History';
import Shell from '@/components/Shell';
import UsersTabs from '@/components/UsersTabs';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, can, fmt, openFile } from '@/lib/api';
import { qs } from '@/lib/reports';

/** ITD Users > All Users: filters, login / logout, export, export permissions. */
export default function Users() {
  const [f, setF] = useState({ q: '', roleId: '', hubId: '', status: '', staff: 'staff' });
  const query = qs(f);
  const users = useApi<any[]>(`/users?${query}`);
  const roles = useApi<any[]>('/roles');
  const hubs = useApi<any[]>('/hubs');
  const act = useAction();
  const hubCode = (id: string) => hubs.data?.find((x) => x.id === id)?.code ?? '';

  return (
    <Shell title="Users">
      <h1>Users & roles</h1>
      <UsersTabs />
      <ErrorBox error={act.error || users.error} />
      <div className="panel row compact">
        <label>Search<input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Name, email, phone" /></label>
        <label>Role<select value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })}><option value="">All</option>{roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label>Hub<select value={f.hubId} onChange={(e) => setF({ ...f, hubId: e.target.value })}><option value="">All</option>{hubs.data?.map((h) => <option key={h.id} value={h.id}>{h.code}</option>)}</select></label>
        <label>Status<select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="leave">On leave</option></select></label>
        <label>Type<select value={f.staff} onChange={(e) => setF({ ...f, staff: e.target.value })}><option value="">All</option><option value="staff">Staff</option><option value="portal">Customer portal</option></select></label>
        <div className="spacer" />
        {can('users:export') && <><button onClick={() => act.run(() => openFile(`/users/export.csv?${query}`, 'users.csv'))}>Export</button><button onClick={() => act.run(() => openFile(`/users/permissions.csv?${query}`, 'user-permissions.csv'))}>Export permissions</button></>}
        {can('users:create') && <Link className="button primary" href="/users/form">+ New user</Link>}
      </div>
      <div className="panel">
        <div className="table-scroll">
          <table className="dense">
            <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Role</th><th>Hubs</th><th>Books</th><th>Valid till</th><th>Last login</th><th>Last logout</th><th>KYC</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {users.data?.map((u) => (
                <tr key={u.id}>
                  <td><Link href={`/users/form?id=${u.id}`}>{u.name}</Link>{(u.extraPermissions.length > 0 || u.deniedPermissions.length > 0) && <span className="muted" title="Rights changed for this user"> *</span>}</td>
                  <td>{u.email}</td><td>{u.phone ?? ''}</td><td>{u.role.name}</td>
                  <td>{u.hubs.map((h: any) => hubCode(h.hubId)).join(', ') || 'All'}</td><td>{u.awbServiceTypes.join(', ') || 'All'}</td>
                  <td>{fmt.date(u.validTill)}</td><td>{fmt.dateTime(u.lastLoginAt)}</td><td>{fmt.dateTime(u.lastLogoutAt)}</td>
                  <td>{u.kycType ? `${u.kycType}${u.hasKycDoc ? ' ✓' : ''}` : ''}</td>
                  <td>{!u.active ? <Badge value="INACTIVE" /> : u.onLeave ? <Badge value="ON_LEAVE" /> : <Badge value="ACTIVE" />}</td>
                  <td>{can('users:update') && <button className="link" onClick={() => act.run(async () => { await api(`/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } }); await users.reload(); })}>{u.active ? 'Disable' : 'Enable'}</button>}<HistoryButton entity="user" id={u.id} title={u.name} /></td>
                </tr>
              ))}
              {users.data && !users.data.length && <tr><td colSpan={12} className="muted">No users match.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </Shell>
  );
}
